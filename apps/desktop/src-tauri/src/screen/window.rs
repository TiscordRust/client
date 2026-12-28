//! Windows.Graphics.Capture for a single, explicitly approved top-level window.
//! Enumeration reads metadata only. Never crop desktop pixels as a fallback.
use super::{Display, Format};
use windows::{
    Graphics::{
        Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession},
        DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
        SizeInt32,
    },
    Win32::{
        Foundation::HWND,
        Graphics::{
            Direct3D::D3D_DRIVER_TYPE_HARDWARE,
            Direct3D11::*,
            Dxgi::{Common::DXGI_FORMAT_B8G8R8A8_UNORM, IDXGIDevice},
        },
        System::WinRT::{
            Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess},
            Graphics::Capture::IGraphicsCaptureItemInterop,
            RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize,
        },
    },
    core::{Interface, factory},
};
use windows_sys::Win32::{
    Foundation::{HWND as RawWindow, RECT},
    Graphics::Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute},
    UI::WindowsAndMessaging::*,
};

fn owner(hwnd: RawWindow) -> u32 {
    let mut pid = 0;
    unsafe {
        GetWindowThreadProcessId(hwnd, &mut pid);
    }
    pid
}

pub(super) fn target(id: &str) -> Option<(RawWindow, u32)> {
    let (pid, handle) = id.strip_prefix("window:")?.split_once(':')?;
    let pid: u32 = pid.parse().ok()?;
    let hwnd = handle.parse::<usize>().ok()? as RawWindow;
    (pid != 0 && pid != std::process::id() && owner(hwnd) == pid).then_some((hwnd, pid))
}

pub(super) fn list() -> Vec<Display> {
    unsafe extern "system" fn collect(hwnd: RawWindow, context: isize) -> i32 {
        // EnumWindows calls synchronously on this thread. The vector lives until it returns.
        unsafe {
            let pid = owner(hwnd);
            if pid == 0
                || pid == std::process::id()
                || IsWindowVisible(hwnd) == 0
                || IsIconic(hwnd) != 0
                || hwnd == GetShellWindow()
                || GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW != 0
            {
                return 1;
            }
            let mut hidden = 0u32;
            DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED as u32,
                (&mut hidden as *mut u32).cast(),
                4,
            );
            let mut rect = RECT::default();
            let mut title = [0u16; 512];
            let len = GetWindowTextW(hwnd, title.as_mut_ptr(), title.len() as i32);
            if hidden != 0 || len <= 0 || GetWindowRect(hwnd, &mut rect) == 0 {
                return 1;
            }
            let width = rect.right.saturating_sub(rect.left);
            let height = rect.bottom.saturating_sub(rect.top);
            if width < 32 || height < 32 {
                return 1;
            }
            let label: String = String::from_utf16_lossy(&title[..len as usize])
                .chars()
                .filter(|ch| !ch.is_control())
                .collect();
            if label.trim().is_empty() {
                return 1;
            }
            let entries = &mut *(context as *mut Vec<Display>);
            entries.push(Display {
                id: format!("window:{pid}:{}", hwnd as usize),
                label,
                width: width as u32,
                height: height as u32,
                audio: false,
            });
            (entries.len() < 128) as i32
        }
    }
    let mut entries = Vec::<Display>::new();
    unsafe {
        EnumWindows(Some(collect), (&mut entries as *mut Vec<Display>) as isize);
    }
    let audio = super::wasapi::is_available();
    for entry in &mut entries {
        entry.audio = audio;
    }
    entries
}

const PIXELS: DirectXPixelFormat = DirectXPixelFormat::B8G8R8A8UIntNormalized;
struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() }
    }
}

pub(super) struct WindowCapture {
    pub pid: u32,
    hwnd: RawWindow,
    session: GraphicsCaptureSession,
    pool: Direct3D11CaptureFramePool,
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    runtime: IDirect3DDevice,
    size: SizeInt32,
    staging: Option<ID3D11Texture2D>,
    format: Format,
    pixels: Vec<u8>,
    _apartment: Apartment,
}

impl Drop for WindowCapture {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

fn error(e: windows::core::Error) -> String {
    format!("Window capture failed ({e}). Try the system picker.")
}

impl WindowCapture {
    pub fn new(display: &Display, format: Format) -> Result<Self, String> {
        let (hwnd, pid) = target(&display.id).ok_or("The selected window closed.")?;
        unsafe {
            RoInitialize(RO_INIT_MULTITHREADED).map_err(error)?;
            let apartment = Apartment;
            let interop =
                factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>().map_err(error)?;
            let item: GraphicsCaptureItem = interop.CreateForWindow(HWND(hwnd)).map_err(error)?;
            let size = item.Size().map_err(error)?;
            let (mut device, mut context) = (None, None);
            D3D11CreateDevice(
                None,
                D3D_DRIVER_TYPE_HARDWARE,
                Default::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
            .map_err(error)?;
            let device = device.ok_or("Missing D3D11 device")?;
            let context = context.ok_or("Missing D3D11 context")?;
            let dxgi: IDXGIDevice = device.cast().map_err(error)?;
            let runtime: IDirect3DDevice = CreateDirect3D11DeviceFromDXGIDevice(&dxgi)
                .and_then(|obj| obj.cast())
                .map_err(error)?;
            let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&runtime, PIXELS, 2, size)
                .map_err(error)?;
            let session = pool.CreateCaptureSession(&item).map_err(error)?;
            session.StartCapture().map_err(error)?;
            Ok(Self {
                pid,
                hwnd,
                session,
                pool,
                device,
                context,
                runtime,
                size,
                staging: None,
                format,
                pixels: vec![0; format.width as usize * format.height as usize * 4],
                _apartment: apartment,
            })
        }
    }

    pub fn frame(&mut self) -> Result<Vec<u8>, String> {
        if owner(self.hwnd) != self.pid {
            return Err("The shared window was closed.".into());
        }
        let frame = match self.pool.TryGetNextFrame() {
            Ok(frame) => frame,
            // A successful call returning a null COM object means the pool is empty.
            Err(e) if e.code().is_ok() || e.code() == windows::Win32::Foundation::E_POINTER => {
                return Ok(Vec::new());
            }
            Err(e) => return Err(error(e)),
        };
        let size = frame.ContentSize().map_err(error)?;
        if size.Width < 2 || size.Height < 2 {
            return Ok(Vec::new());
        }
        if size != self.size {
            frame.Close().map_err(error)?;
            self.pool
                .Recreate(&self.runtime, PIXELS, 2, size)
                .map_err(error)?;
            self.size = size;
            self.staging = None;
            return Ok(Vec::new());
        }
        let access: IDirect3DDxgiInterfaceAccess =
            frame.Surface().and_then(|s| s.cast()).map_err(error)?;
        unsafe {
            let texture: ID3D11Texture2D = access.GetInterface().map_err(error)?;
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            texture.GetDesc(&mut desc);
            if desc.Width != size.Width as u32
                || desc.Height != size.Height as u32
                || desc.Format != DXGI_FORMAT_B8G8R8A8_UNORM
            {
                return Err("Unexpected window surface".into());
            }
            if self.staging.is_none() {
                desc.Usage = D3D11_USAGE_STAGING;
                desc.BindFlags = 0;
                desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                desc.MiscFlags = 0;
                self.device
                    .CreateTexture2D(&desc, None, Some(&mut self.staging))
                    .map_err(error)?;
            }
            let staging = self.staging.as_ref().ok_or("Missing window frame buffer")?;
            self.context.CopyResource(staging, &texture);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.context
                .Map(staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                .map_err(error)?;
            let pitch = mapped.RowPitch as usize;
            let (w, h) = (desc.Width as usize, desc.Height as usize);
            if mapped.pData.is_null() || pitch < w * 4 {
                self.context.Unmap(staging, 0);
                return Err("Invalid frame stride".into());
            }
            let src = std::slice::from_raw_parts(mapped.pData.cast::<u8>(), pitch * h);
            fit_frame(&mut self.pixels, self.format, src, pitch, w, h);
            self.context.Unmap(staging, 0);
        }
        frame.Close().map_err(error)?;
        self.format.encode(&self.pixels)
    }
}

// Preserve the encoder's dimensions across window resizes without stretching.
fn fit_frame(dst: &mut [u8], format: Format, src: &[u8], pitch: usize, w: usize, h: usize) {
    let (width, height) = (format.width as usize, format.height as usize);
    let dw = width.min(height * w / h).max(1);
    let dh = height.min(width * h / w).max(1);
    if dw != width || dh != height {
        dst.fill(0);
    }
    for y in 0..dh {
        let start = ((y + (height - dh) / 2) * width + (width - dw) / 2) * 4;
        let row = &mut dst[start..start + dw * 4];
        let offset = y * h / dh * pitch;
        let input = &src[offset..offset + w * 4];
        if dw == w {
            row.copy_from_slice(input);
            continue;
        }
        for (x, pixel) in row.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            let sx = x * w / dw * 4;
            pixel.copy_from_slice(&input[sx..sx + 4]);
        }
    }
}

#[test]
fn resize_preserves_aspect_and_clears_previous_pixels() {
    let mut pixels = [255; 64];
    fit_frame(
        &mut pixels,
        Format {
            width: 4,
            height: 4,
            fps: 30,
            audio: false,
        },
        &[42; 32],
        16,
        4,
        2,
    );
    assert_eq!(&pixels[0..16], &[0; 16]);
    assert_eq!(&pixels[16..48], &[42; 32]);
    assert_eq!(&pixels[48..64], &[0; 16]);
}
