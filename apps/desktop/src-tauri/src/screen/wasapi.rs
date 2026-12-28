//! Windows WASAPI Process Loopback capture that excludes Tiscord's own process tree
//! (`PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE`, Windows 10 2004+ / Windows 11).
//!
//! Emits little-endian mono 48 kHz `f32` PCM samples matching `quartz/mod.rs` and
//! `apps/ui/src/lib/nativeScreen.ts` (`[u32 LE byte_count][f32 PCM...][optional JPEG]`).

use std::{
    ffi::c_void,
    sync::{
        Arc, Condvar, Mutex,
        atomic::{AtomicBool, AtomicU32, Ordering},
    },
    thread::{self, JoinHandle},
    time::Duration,
};

use windows::{
    Win32::{
        Foundation::{E_NOINTERFACE, E_POINTER, S_OK},
        Media::Audio::{
            AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
            AUDCLNT_STREAMFLAGS_LOOPBACK, AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
            AUDIOCLIENT_ACTIVATION_PARAMS, AUDIOCLIENT_ACTIVATION_PARAMS_0,
            AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK, AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS,
            ActivateAudioInterfaceAsync, IActivateAudioInterfaceCompletionHandler,
            IActivateAudioInterfaceCompletionHandler_Vtbl, IAudioCaptureClient, IAudioClient,
            PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE,
            PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
            VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, WAVE_FORMAT_PCM, WAVEFORMATEX,
        },
        System::{
            Com::{
                COINIT_MULTITHREADED, CoInitializeEx, CoUninitialize,
                StructuredStorage::{PROPVARIANT, PROPVARIANT_0_0, PROPVARIANT_0_0_0},
            },
            Threading::GetCurrentProcessId,
            Variant::VT_BLOB,
        },
    },
    core::{GUID, HRESULT, IUnknown, IUnknown_Vtbl, Interface},
};

const TARGET_SAMPLE_RATE: u32 = 48_000;
const TARGET_CHANNELS: u16 = 2; // Stereo requested from Process Loopback, downmixed to mono f32.
const MAX_BUFFER_BYTES: usize = 96_000; // 24,000 mono f32 samples (0.5s at 48 kHz), matching macOS.
const MAX_BUFFER_SAMPLES: usize = MAX_BUFFER_BYTES / 4;

struct ComGuard(bool);
impl ComGuard {
    fn init() -> Self {
        unsafe { Self(CoInitializeEx(None, COINIT_MULTITHREADED).is_ok()) }
    }
}
impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.0 {
            unsafe { CoUninitialize() };
        }
    }
}

// IAgileObject IID: {94EA2B94-E9CC-49E0-C0FF-EE64CA8F5B90}
const IID_IAGILE_OBJECT: GUID = GUID::from_u128(0x94ea_2b94_e9cc_49e0_c0ff_ee64_ca8f_5b90);

/// Minimal manual COM implementation of `IActivateAudioInterfaceCompletionHandler`
/// (avoids `#[implement]` proc-macro `windows-core` version mismatch with `Cargo.lock`).
#[repr(C)]
struct CompletionHandler {
    vtbl: *const IActivateAudioInterfaceCompletionHandler_Vtbl,
    refs: AtomicU32,
    done: Arc<(Mutex<bool>, Condvar)>,
}

const COMPLETION_VTBL: IActivateAudioInterfaceCompletionHandler_Vtbl =
    IActivateAudioInterfaceCompletionHandler_Vtbl {
        base__: IUnknown_Vtbl {
            QueryInterface: completion_query_interface,
            AddRef: completion_add_ref,
            Release: completion_release,
        },
        ActivateCompleted: completion_activate_completed,
    };

unsafe extern "system" fn completion_query_interface(
    this: *mut c_void,
    iid: *const GUID,
    ppv: *mut *mut c_void,
) -> HRESULT {
    if ppv.is_null() {
        return E_POINTER;
    }
    unsafe { *ppv = std::ptr::null_mut() };
    if iid.is_null() {
        return E_POINTER;
    }
    let requested = unsafe { *iid };
    if requested == IUnknown::IID
        || requested == IActivateAudioInterfaceCompletionHandler::IID
        || requested == IID_IAGILE_OBJECT
    {
        unsafe {
            *ppv = this;
            completion_add_ref(this);
        }
        S_OK
    } else {
        E_NOINTERFACE
    }
}

unsafe extern "system" fn completion_add_ref(this: *mut c_void) -> u32 {
    let handler = unsafe { &*(this as *const CompletionHandler) };
    handler.refs.fetch_add(1, Ordering::Relaxed) + 1
}

unsafe extern "system" fn completion_release(this: *mut c_void) -> u32 {
    let handler = unsafe { &*(this as *const CompletionHandler) };
    let prev = handler.refs.fetch_sub(1, Ordering::Release);
    if prev == 1 {
        std::sync::atomic::fence(Ordering::Acquire);
        unsafe {
            drop(Box::from_raw(this as *mut CompletionHandler));
        }
    }
    prev - 1
}

unsafe extern "system" fn completion_activate_completed(
    this: *mut c_void,
    _op: *mut c_void,
) -> HRESULT {
    let handler = unsafe { &*(this as *const CompletionHandler) };
    let (lock, cvar) = &*handler.done;
    let mut finished = lock.lock().unwrap_or_else(|e| e.into_inner());
    *finished = true;
    cvar.notify_all();
    S_OK
}

impl CompletionHandler {
    fn create(done: Arc<(Mutex<bool>, Condvar)>) -> IActivateAudioInterfaceCompletionHandler {
        let raw = Box::into_raw(Box::new(Self {
            vtbl: &COMPLETION_VTBL,
            refs: AtomicU32::new(1),
            done,
        }));
        unsafe { IActivateAudioInterfaceCompletionHandler::from_raw(raw.cast()) }
    }
}

/// Checks whether Windows Process Loopback audio capture is available on this system.
pub fn is_available() -> bool {
    super::dxgi::probe_wasapi_loopback().is_ok()
}

pub struct ProcessLoopback {
    stop: Arc<AtomicBool>,
    buffer: Arc<Mutex<Vec<f32>>>,
    worker: Option<JoinHandle<()>>,
}

/// Finds the direct child `msedgewebview2.exe` (WebView2 Browser Process) of `host_pid`.
///
/// Windows `PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE` only excludes the target process
/// and its *direct* children — it does NOT exclude grandchildren. In Tauri on Windows, audio is
/// rendered by Chromium's AudioService utility process, which is a direct child of the WebView2
/// browser process (and thus a *grandchild* of `Tiscord.exe`). Targeting the WebView2 browser PID
/// places `AudioService` at depth 1 so Windows excludes 100% of Tiscord's audio.
pub fn find_webview2_browser_pid(host_pid: u32) -> Option<u32> {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, INVALID_HANDLE_VALUE},
        System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
            TH32CS_SNAPPROCESS,
        },
    };
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE || snap.is_null() {
            return None;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut found = None;
        if Process32FirstW(snap, &mut entry) != 0 {
            loop {
                if entry.th32ParentProcessID == host_pid {
                    let len = entry
                        .szExeFile
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(entry.szExeFile.len());
                    let name = String::from_utf16_lossy(&entry.szExeFile[..len]);
                    if name.eq_ignore_ascii_case("msedgewebview2.exe") {
                        found = Some(entry.th32ProcessID);
                        break;
                    }
                }
                if Process32NextW(snap, &mut entry) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snap);
        found
    }
}

/// Resolves the best PID to exclude from WASAPI Process Loopback:
/// Tiscord's WebView2 browser process when running inside Tauri, or the current process otherwise.
pub fn resolve_exclusion_pid() -> u32 {
    let current_pid = unsafe { GetCurrentProcessId() };
    find_webview2_browser_pid(current_pid).unwrap_or(current_pid)
}

impl ProcessLoopback {
    pub fn start() -> Result<Self, String> {
        Self::start_excluding(resolve_exclusion_pid())
    }

    pub fn start_excluding(target_pid: u32) -> Result<Self, String> {
        Self::for_process(target_pid, false)
    }

    pub(super) fn for_process(target_pid: u32, include: bool) -> Result<Self, String> {
        let stop = Arc::new(AtomicBool::new(false));
        let buffer: Arc<Mutex<Vec<f32>>> = Arc::new(Mutex::new(Vec::with_capacity(8192)));
        let (init_tx, init_rx) = std::sync::mpsc::sync_channel::<Result<(), String>>(1);

        let stop_bg = stop.clone();
        let buf_bg = buffer.clone();
        let worker = thread::Builder::new()
            .name("wasapi-loopback".into())
            .spawn(move || capture_loop(target_pid, include, stop_bg, buf_bg, init_tx))
            .map_err(|e| format!("Failed to spawn WASAPI audio thread: {e}"))?;

        match init_rx.recv_timeout(Duration::from_secs(5)) {
            Ok(Ok(())) => Ok(Self {
                stop,
                buffer,
                worker: Some(worker),
            }),
            Ok(Err(e)) => {
                stop.store(true, Ordering::SeqCst);
                let _ = worker.join();
                Err(e)
            }
            Err(_) => {
                stop.store(true, Ordering::SeqCst);
                Err("WASAPI Process Loopback initialization timed out".into())
            }
        }
    }

    /// Drains all captured mono 48 kHz `f32` samples as little-endian bytes.
    pub fn drain_le_bytes(&self) -> Result<Vec<u8>, String> {
        if self.worker.as_ref().is_none_or(JoinHandle::is_finished) {
            return Err("System audio device disconnected. Restart sharing to reconnect.".into());
        }
        let mut guard = self.buffer.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_empty() {
            return Ok(Vec::new());
        }
        let mut bytes = Vec::with_capacity(guard.len() * 4);
        for sample in guard.drain(..) {
            bytes.extend_from_slice(&sample.to_le_bytes());
        }
        Ok(bytes)
    }
}

impl Drop for ProcessLoopback {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

/// Converts interleaved 16-bit PCM frames to mono `f32` samples in `[-1.0, 1.0]`.
pub fn i16_interleaved_to_mono_f32(raw: &[u8], channels: usize) -> Vec<f32> {
    if channels == 0 || raw.len() < channels * 2 {
        return Vec::new();
    }
    let frame_bytes = channels * 2;
    let frames = raw.len() / frame_bytes;
    let mut out = Vec::with_capacity(frames);
    for f in 0..frames {
        let mut sum = 0.0f32;
        for c in 0..channels {
            let off = f * frame_bytes + c * 2;
            let sample = i16::from_le_bytes([raw[off], raw[off + 1]]);
            sum += sample as f32 / 32_768.0;
        }
        out.push(sum / channels as f32);
    }
    out
}

/// Packs audio bytes and optional JPEG bytes using Tiscord's native IPC frame format:
/// `[u32 LE audio_byte_count][audio bytes][optional JPEG bytes]`.
pub fn pack_av_packet(audio: &[u8], jpeg: &[u8]) -> Vec<u8> {
    let mut packet = Vec::with_capacity(4 + audio.len() + jpeg.len());
    packet.extend_from_slice(&(audio.len() as u32).to_le_bytes());
    packet.extend_from_slice(audio);
    packet.extend_from_slice(jpeg);
    packet
}

unsafe fn activate_process_loopback_client(
    target_pid: u32,
    include: bool,
) -> Result<IAudioClient, String> {
    let mut params = AUDIOCLIENT_ACTIVATION_PARAMS {
        ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
        Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 {
            ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
                TargetProcessId: target_pid,
                ProcessLoopbackMode: if include {
                    PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE
                } else {
                    PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE
                },
            },
        },
    };

    let blob = windows::Win32::System::Com::BLOB {
        cbSize: std::mem::size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>() as u32,
        pBlobData: (&mut params as *mut AUDIOCLIENT_ACTIVATION_PARAMS).cast(),
    };
    // VT_BLOB borrows params on our stack. The windows crate calls
    // PropVariantClear on drop, which would CoTaskMemFree this stack pointer.
    let mut prop = std::mem::ManuallyDrop::new(PROPVARIANT::default());
    let inner = std::mem::ManuallyDrop::new(PROPVARIANT_0_0 {
        vt: VT_BLOB,
        wReserved1: 0,
        wReserved2: 0,
        wReserved3: 0,
        Anonymous: PROPVARIANT_0_0_0 { blob },
    });
    prop.Anonymous.Anonymous = inner;

    let done = Arc::new((Mutex::new(false), Condvar::new()));
    let handler = CompletionHandler::create(done.clone());

    let op = unsafe {
        ActivateAudioInterfaceAsync(
            VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
            &IAudioClient::IID,
            Some(&*prop),
            &handler,
        )
    }
    .map_err(|e| format!("ActivateAudioInterfaceAsync failed: {e}"))?;

    let (lock, cvar) = &*done;
    let guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    let (guard, timeout) = cvar
        .wait_timeout_while(guard, Duration::from_secs(4), |finished| !*finished)
        .unwrap_or_else(|e| e.into_inner());
    if timeout.timed_out() && !*guard {
        drop(op);
        return Err("Timed out waiting for WASAPI Process Loopback activation".into());
    }
    drop(guard);

    let mut hr = windows::core::HRESULT(0);
    let mut unk = None;
    let res = unsafe { op.GetActivateResult(&mut hr, &mut unk) };
    drop(op);
    res.map_err(|e| format!("GetActivateResult failed: {e}"))?;
    if hr.is_err() {
        return Err(format!("Process Loopback activation returned {hr:?}"));
    }
    let unk = unk.ok_or("Process Loopback returned null interface")?;
    unk.cast::<IAudioClient>()
        .map_err(|e| format!("IAudioClient cast failed: {e}"))
}

fn capture_loop(
    target_pid: u32,
    include: bool,
    stop: Arc<AtomicBool>,
    buffer: Arc<Mutex<Vec<f32>>>,
    init_tx: std::sync::mpsc::SyncSender<Result<(), String>>,
) {
    let _com = ComGuard::init();

    let setup = unsafe {
        (|| -> Result<(IAudioClient, IAudioCaptureClient), String> {
            let client = activate_process_loopback_client(target_pid, include)?;
            let block_align = TARGET_CHANNELS * 2; // 16-bit PCM
            let wfx = WAVEFORMATEX {
                wFormatTag: WAVE_FORMAT_PCM as u16,
                nChannels: TARGET_CHANNELS,
                nSamplesPerSec: TARGET_SAMPLE_RATE,
                nAvgBytesPerSec: TARGET_SAMPLE_RATE * block_align as u32,
                nBlockAlign: block_align,
                wBitsPerSample: 16,
                cbSize: 0,
            };
            let flags = AUDCLNT_STREAMFLAGS_LOOPBACK
                | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
            client
                .Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 200_000, 0, &wfx, None)
                .map_err(|e| format!("IAudioClient::Initialize failed: {e}"))?;
            let capture: IAudioCaptureClient = client
                .GetService()
                .map_err(|e| format!("GetService(IAudioCaptureClient) failed: {e}"))?;
            client
                .Start()
                .map_err(|e| format!("IAudioClient::Start failed: {e}"))?;
            Ok((client, capture))
        })()
    };

    let (client, capture) = match setup {
        Ok(pair) => {
            let _ = init_tx.send(Ok(()));
            pair
        }
        Err(err) => {
            let _ = init_tx.send(Err(err));
            return;
        }
    };

    let frame_bytes = (TARGET_CHANNELS as usize) * 2;
    'stream: while !stop.load(Ordering::Relaxed) {
        thread::sleep(Duration::from_millis(10));
        unsafe {
            while !stop.load(Ordering::Relaxed) {
                let Ok(pkt_frames) = capture.GetNextPacketSize() else {
                    break 'stream;
                };
                if pkt_frames == 0 {
                    break;
                }
                let mut data_ptr = std::ptr::null_mut();
                let mut frames_read = 0u32;
                let mut flags = 0u32;
                if capture
                    .GetBuffer(&mut data_ptr, &mut frames_read, &mut flags, None, None)
                    .is_err()
                {
                    break 'stream;
                }
                let count = frames_read as usize;
                let samples = if count > 0 && !data_ptr.is_null() {
                    // AUDCLNT_BUFFERFLAGS_SILENT == 0x2
                    if (flags & 0x2) != 0 {
                        vec![0.0f32; count]
                    } else {
                        let raw = std::slice::from_raw_parts(data_ptr, count * frame_bytes);
                        i16_interleaved_to_mono_f32(raw, TARGET_CHANNELS as usize)
                    }
                } else {
                    Vec::new()
                };
                if capture.ReleaseBuffer(frames_read).is_err() {
                    break 'stream;
                }

                if !samples.is_empty() {
                    let mut guard = buffer.lock().unwrap_or_else(|e| e.into_inner());
                    if guard.len() + samples.len() > MAX_BUFFER_SAMPLES {
                        guard.clear();
                    }
                    guard.extend_from_slice(&samples);
                }
            }
        }
    }

    unsafe {
        let _ = client.Stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Exercise the real Windows activation callback and PROPVARIANT lifetime.
    // No Start or GetBuffer calls: this does not capture audio.
    #[test]
    #[ignore = "requires Windows process loopback support and a running audio service"]
    fn repeated_process_loopback_activation() {
        let _com = ComGuard::init();
        let pid = unsafe { GetCurrentProcessId() };
        for _ in 0..10 {
            let client =
                unsafe { activate_process_loopback_client(pid, false) }.expect("activate loopback");
            drop(client);
        }
    }

    #[test]
    #[ignore = "live Windows audio loopback exclusion test (plays brief quiet tone)"]
    fn process_loopback_excludes_self_and_descendants_but_captures_others() {
        use windows::Win32::Media::Audio::{
            IAudioRenderClient, IMMDeviceEnumerator, MMDeviceEnumerator, eConsole, eRender,
        };
        use windows::Win32::System::Com::{CLSCTX_ALL, CoCreateInstance};

        // Helper mode: if invoked as child/grandchild helper, either spawn grandchild or render a quiet tone.
        if let Ok(role) = std::env::var("TISCORD_WASAPI_TEST_ROLE") {
            if role == "child" {
                let exe = std::env::current_exe().unwrap();
                let status = std::process::Command::new(exe)
                    .args([
                        "--exact",
                        "screen::wasapi::tests::process_loopback_excludes_self_and_descendants_but_captures_others",
                        "--ignored",
                        "--nocapture",
                    ])
                    .env("TISCORD_WASAPI_TEST_ROLE", "grandchild")
                    .status()
                    .unwrap();
                assert!(status.success());
                return;
            }
            if role == "grandchild" {
                let _com = ComGuard::init();
                unsafe {
                    let enumerator: IMMDeviceEnumerator =
                        CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).unwrap();
                    let device = enumerator
                        .GetDefaultAudioEndpoint(eRender, eConsole)
                        .unwrap();
                    let client: IAudioClient = device.Activate(CLSCTX_ALL, None).unwrap();
                    let block_align = TARGET_CHANNELS * 2;
                    let wfx = WAVEFORMATEX {
                        wFormatTag: WAVE_FORMAT_PCM as u16,
                        nChannels: TARGET_CHANNELS,
                        nSamplesPerSec: TARGET_SAMPLE_RATE,
                        nAvgBytesPerSec: TARGET_SAMPLE_RATE * block_align as u32,
                        nBlockAlign: block_align,
                        wBitsPerSample: 16,
                        cbSize: 0,
                    };
                    client
                        .Initialize(
                            AUDCLNT_SHAREMODE_SHARED,
                            AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                                | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                            500_000,
                            0,
                            &wfx,
                            None,
                        )
                        .unwrap();
                    let render: IAudioRenderClient = client.GetService().unwrap();
                    let buf_frames = client.GetBufferSize().unwrap();
                    let frames_to_write = (TARGET_SAMPLE_RATE / 4).min(buf_frames); // 250ms
                    let ptr = render.GetBuffer(frames_to_write).unwrap();
                    let slice = std::slice::from_raw_parts_mut(
                        ptr as *mut i16,
                        frames_to_write as usize * TARGET_CHANNELS as usize,
                    );
                    for f in 0..frames_to_write as usize {
                        let t = f as f32 / TARGET_SAMPLE_RATE as f32;
                        let s = ((2.0 * std::f32::consts::PI * 440.0 * t).sin() * 1200.0) as i16;
                        slice[f * 2] = s;
                        slice[f * 2 + 1] = s;
                    }
                    render.ReleaseBuffer(frames_to_write, 0).unwrap();
                    client.Start().unwrap();
                    thread::sleep(Duration::from_millis(300));
                    let _ = client.Stop();
                }
                return;
            }
        }

        let measure_rms = |bytes: &[u8]| -> f32 {
            let samples: Vec<f32> = bytes
                .as_chunks::<4>()
                .0
                .iter()
                .map(|c| f32::from_le_bytes(*c))
                .collect();
            if samples.is_empty() {
                return 0.0;
            }
            let sum_sq: f32 = samples.iter().map(|s| s * s).sum();
            (sum_sq / samples.len() as f32).sqrt()
        };

        let render_self_tone = || {
            let _com = ComGuard::init();
            unsafe {
                let enumerator: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).unwrap();
                let device = enumerator
                    .GetDefaultAudioEndpoint(eRender, eConsole)
                    .unwrap();
                let client: IAudioClient = device.Activate(CLSCTX_ALL, None).unwrap();
                let block_align = TARGET_CHANNELS * 2;
                let wfx = WAVEFORMATEX {
                    wFormatTag: WAVE_FORMAT_PCM as u16,
                    nChannels: TARGET_CHANNELS,
                    nSamplesPerSec: TARGET_SAMPLE_RATE,
                    nAvgBytesPerSec: TARGET_SAMPLE_RATE * block_align as u32,
                    nBlockAlign: block_align,
                    wBitsPerSample: 16,
                    cbSize: 0,
                };
                client
                    .Initialize(
                        AUDCLNT_SHAREMODE_SHARED,
                        AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                            | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                        500_000,
                        0,
                        &wfx,
                        None,
                    )
                    .unwrap();
                let render: IAudioRenderClient = client.GetService().unwrap();
                let buf_frames = client.GetBufferSize().unwrap();
                let frames_to_write = (TARGET_SAMPLE_RATE / 4).min(buf_frames);
                let ptr = render.GetBuffer(frames_to_write).unwrap();
                let slice = std::slice::from_raw_parts_mut(
                    ptr as *mut i16,
                    frames_to_write as usize * TARGET_CHANNELS as usize,
                );
                for f in 0..frames_to_write as usize {
                    let t = f as f32 / TARGET_SAMPLE_RATE as f32;
                    let s = ((2.0 * std::f32::consts::PI * 440.0 * t).sin() * 1200.0) as i16;
                    slice[f * 2] = s;
                    slice[f * 2 + 1] = s;
                }
                render.ReleaseBuffer(frames_to_write, 0).unwrap();
                client.Start().unwrap();
                thread::sleep(Duration::from_millis(300));
                let _ = client.Stop();
            }
        };

        // Case 0: Self-process tone with self-excluded loopback vs unexcluded loopback!
        let lb0_un = ProcessLoopback::start_excluding(4).expect("start lb0_un");
        let _ = lb0_un.drain_le_bytes();
        let h0 = thread::spawn(render_self_tone);
        let mut cap0_un = Vec::new();
        for _ in 0..25 {
            thread::sleep(Duration::from_millis(20));
            cap0_un.extend_from_slice(&lb0_un.drain_le_bytes().unwrap());
        }
        h0.join().unwrap();
        drop(lb0_un);

        let lb0_ex = ProcessLoopback::start().expect("start lb0_ex");
        let _ = lb0_ex.drain_le_bytes();
        let h1 = thread::spawn(render_self_tone);
        let mut cap0_ex = Vec::new();
        for _ in 0..25 {
            thread::sleep(Duration::from_millis(20));
            cap0_ex.extend_from_slice(&lb0_ex.drain_le_bytes().unwrap());
        }
        h1.join().unwrap();
        drop(lb0_ex);

        // Case 0b: Direct child tone (NO grandchild) with self-excluded loopback!
        let lb_child_ex = ProcessLoopback::start().expect("start lb_child_ex");
        let _ = lb_child_ex.drain_le_bytes();
        let exe = std::env::current_exe().unwrap();
        let mut direct_child = std::process::Command::new(&exe)
            .args([
                "--exact",
                "screen::wasapi::tests::process_loopback_excludes_self_and_descendants_but_captures_others",
                "--ignored",
                "--nocapture",
            ])
            .env("TISCORD_WASAPI_TEST_ROLE", "grandchild")
            .spawn()
            .unwrap();
        let mut cap_child_ex = Vec::new();
        for _ in 0..40 {
            thread::sleep(Duration::from_millis(20));
            cap_child_ex.extend_from_slice(&lb_child_ex.drain_le_bytes().unwrap());
            if direct_child.try_wait().unwrap().is_some() {
                thread::sleep(Duration::from_millis(40));
                cap_child_ex.extend_from_slice(&lb_child_ex.drain_le_bytes().unwrap());
                break;
            }
        }
        let _ = direct_child.wait();
        drop(lb_child_ex);

        println!(
            "DIAGNOSTIC: self_unexcluded_rms={:.6}, self_excluded_rms={:.6}, direct_child_excluded_rms={:.6}",
            measure_rms(&cap0_un),
            measure_rms(&cap0_ex),
            measure_rms(&cap_child_ex),
        );

        let run_grandchild = || {
            let exe = std::env::current_exe().unwrap();
            std::process::Command::new(exe)
                .args([
                    "--exact",
                    "screen::wasapi::tests::process_loopback_excludes_self_and_descendants_but_captures_others",
                    "--ignored",
                    "--nocapture",
                ])
                .env("TISCORD_WASAPI_TEST_ROLE", "child")
                .spawn()
                .unwrap()
        };

        // Case 1: Exclude an unrelated PID (PID 4 = System) -> grandchild tone SHOULD be captured.
        let lb_unexcluded = ProcessLoopback::start_excluding(4).expect("start unexcluded loopback");
        let _ = lb_unexcluded.drain_le_bytes();
        let mut child1 = run_grandchild();
        let mut captured_unexcluded = Vec::new();
        for _ in 0..40 {
            thread::sleep(Duration::from_millis(20));
            captured_unexcluded.extend_from_slice(&lb_unexcluded.drain_le_bytes().unwrap());
            if child1.try_wait().unwrap().is_some() {
                thread::sleep(Duration::from_millis(40));
                captured_unexcluded.extend_from_slice(&lb_unexcluded.drain_le_bytes().unwrap());
                break;
            }
        }
        let _ = child1.wait();
        drop(lb_unexcluded);
        let rms_unexcluded = measure_rms(&captured_unexcluded);

        // Case 2: Exclude child's PID (simulating WebView2 browser PID) -> grandchild (AudioService) MUST be excluded!
        let mut child2 = run_grandchild();
        let child2_pid = child2.id();
        let lb_excluded = ProcessLoopback::start_excluding(child2_pid)
            .expect("start browser-pid-excluded loopback");
        let _ = lb_excluded.drain_le_bytes();
        let mut captured_excluded = Vec::new();
        for _ in 0..40 {
            thread::sleep(Duration::from_millis(20));
            captured_excluded.extend_from_slice(&lb_excluded.drain_le_bytes().unwrap());
            if child2.try_wait().unwrap().is_some() {
                thread::sleep(Duration::from_millis(40));
                captured_excluded.extend_from_slice(&lb_excluded.drain_le_bytes().unwrap());
                break;
            }
        }
        let _ = child2.wait();
        drop(lb_excluded);
        let rms_excluded = measure_rms(&captured_excluded);

        println!(
            "WASAPI loopback test: unexcluded_bytes={} rms={:.6}, excluded_bytes={} rms={:.6}",
            captured_unexcluded.len(),
            rms_unexcluded,
            captured_excluded.len(),
            rms_excluded
        );
        assert!(
            rms_unexcluded > 0.005,
            "Expected unexcluded loopback to capture tone (rms={rms_unexcluded})"
        );
        assert!(
            rms_excluded < rms_unexcluded * 0.1,
            "Expected self-excluded loopback to suppress grandchild audio! unexcluded={rms_unexcluded}, excluded={rms_excluded}"
        );
    }

    #[test]
    fn converts_stereo_i16_pcm_to_mono_f32() {
        // Frame 0: L=16384 (+0.5), R=-16384 (-0.5) => mono 0.0
        // Frame 1: L=16384 (+0.5), R=16384 (+0.5) => mono +0.5
        let mut raw = Vec::new();
        for s in [16384i16, -16384, 16384, 16384] {
            raw.extend_from_slice(&s.to_le_bytes());
        }
        let mono = i16_interleaved_to_mono_f32(&raw, 2);
        assert_eq!(mono.len(), 2);
        assert!((mono[0] - 0.0).abs() < 1e-4);
        assert!((mono[1] - 0.5).abs() < 1e-4);
    }

    #[test]
    fn av_packet_uses_u32_le_audio_length_prefix() {
        let pkt = pack_av_packet(&[1, 2, 3, 4, 5, 6, 7, 8], &[0xFF, 0xD8]);
        assert_eq!(u32::from_le_bytes([pkt[0], pkt[1], pkt[2], pkt[3]]), 8);
        assert_eq!(&pkt[4..12], &[1, 2, 3, 4, 5, 6, 7, 8]);
        assert_eq!(&pkt[12..], &[0xFF, 0xD8]);
    }

    #[test]
    fn resolves_non_zero_exclusion_pid_and_handles_missing_webview2() {
        assert_eq!(find_webview2_browser_pid(0), None);
        assert!(resolve_exclusion_pid() != 0);
    }
}
