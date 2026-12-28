use std::collections::HashSet;

#[cfg(not(target_os = "windows"))]
use enigo::Coordinate;
use enigo::{Axis, Button as EButton, Direction, Enigo, Key, Keyboard, Mouse, Settings};

use crate::{Button, DisplayRect, InputEvent, RemoteError};

pub trait InputBackend {
    fn host_pointer(&mut self) -> Option<(i32, i32)> {
        None
    }
    fn apply(&mut self, ev: &InputEvent) -> Result<(), RemoteError>;
    /// Release every key/button this backend pressed (called when control ends).
    fn release_all(&mut self);
    /// Optionally map normalized mouse coordinates onto a specific monitor rectangle.
    fn set_display(&mut self, _rect: Option<DisplayRect>) {}
}

pub struct EnigoBackend {
    enigo: Enigo,
    keys_down: HashSet<String>,
    buttons_down: HashSet<u8>,
    display: Option<DisplayRect>,
    #[cfg(windows)]
    pointer: HostPointer,
}

impl EnigoBackend {
    pub fn new() -> Result<Self, RemoteError> {
        let enigo =
            Enigo::new(&Settings::default()).map_err(|e| RemoteError::Backend(e.to_string()))?;
        Ok(Self {
            enigo,
            keys_down: HashSet::new(),
            buttons_down: HashSet::new(),
            display: None,
            #[cfg(windows)]
            pointer: HostPointer::default(),
        })
    }
}

#[derive(Default)]
#[cfg(any(windows, test))]
struct HostPointer {
    last: Option<(i32, i32)>,
    moved: Option<std::time::Instant>,
}

#[cfg(any(windows, test))]
impl HostPointer {
    fn busy(&mut self, pos: (i32, i32), held: bool, now: std::time::Instant) -> bool {
        if self.last.replace(pos).is_some_and(|last| last != pos) || held {
            self.moved = Some(now);
        }
        self.moved
            .is_some_and(|at| now.duration_since(at).as_millis() < 750)
    }
}

#[test]
fn host_motion_temporarily_preempts_remote_input() {
    use std::time::{Duration, Instant};
    let mut pointer = HostPointer::default();
    let now = Instant::now();
    assert!(!pointer.busy((1, 1), false, now));
    pointer.last = Some((4, 2)); // injected move
    assert!(!pointer.busy((4, 2), false, now));
    assert!(pointer.busy((5, 2), false, now));
    assert!(pointer.busy((5, 2), false, now + Duration::from_millis(500)));
    assert!(!pointer.busy((5, 2), false, now + Duration::from_secs(1)));
    assert!(pointer.busy((5, 2), true, now + Duration::from_secs(2)));
}

fn be<E: std::fmt::Display>(e: E) -> RemoteError {
    RemoteError::Backend(e.to_string())
}

fn map_key(name: &str) -> Option<Key> {
    Some(match name {
        "Enter" => Key::Return,
        "Backspace" => Key::Backspace,
        "Tab" => Key::Tab,
        "Escape" => Key::Escape,
        "Delete" => Key::Delete,
        "CapsLock" => Key::CapsLock,
        "ArrowUp" => Key::UpArrow,
        "ArrowDown" => Key::DownArrow,
        "ArrowLeft" => Key::LeftArrow,
        "ArrowRight" => Key::RightArrow,
        "Home" => Key::Home,
        "End" => Key::End,
        "PageUp" => Key::PageUp,
        "PageDown" => Key::PageDown,
        "Shift" => Key::Shift,
        "Control" => Key::Control,
        "Alt" => Key::Alt,
        "Meta" => Key::Meta,
        " " => Key::Space,
        "F1" => Key::F1,
        "F2" => Key::F2,
        "F3" => Key::F3,
        "F4" => Key::F4,
        "F5" => Key::F5,
        "F6" => Key::F6,
        "F7" => Key::F7,
        "F8" => Key::F8,
        "F9" => Key::F9,
        "F10" => Key::F10,
        "F11" => Key::F11,
        "F12" => Key::F12,
        "AudioVolumeUp" => Key::VolumeUp,
        "AudioVolumeDown" => Key::VolumeDown,
        "AudioVolumeMute" => Key::VolumeMute,
        "MediaPlayPause" => Key::MediaPlayPause,
        "MediaTrackNext" => Key::MediaNextTrack,
        "MediaTrackPrevious" => Key::MediaPrevTrack,
        #[cfg(any(target_os = "windows", all(unix, not(target_os = "macos"))))]
        "Insert" => Key::Insert,
        #[cfg(any(target_os = "windows", all(unix, not(target_os = "macos"))))]
        "PrintScreen" => Key::PrintScr,
        #[cfg(any(target_os = "windows", all(unix, not(target_os = "macos"))))]
        "Pause" => Key::Pause,
        #[cfg(any(target_os = "windows", all(unix, not(target_os = "macos"))))]
        "NumLock" => Key::Numlock,
        s if s.chars().count() == 1 => Key::Unicode(s.chars().next()?),
        _ => return None,
    })
}

/// When a shortcut modifier (Ctrl/Alt/Meta) is held, map physical DOM `code` ("KeyC", "Digit1")
/// to its Latin character so shortcuts work even if the controller uses a non-Latin keyboard layout.
fn shortcut_char_from_code(code: &str) -> Option<char> {
    if let Some(rest) = code.strip_prefix("Key") {
        let ch = rest.chars().next()?;
        if rest.len() == 1 && ch.is_ascii_alphabetic() {
            return Some(ch.to_ascii_lowercase());
        }
    }
    if let Some(rest) = code.strip_prefix("Digit") {
        let ch = rest.chars().next()?;
        if rest.len() == 1 && ch.is_ascii_digit() {
            return Some(ch);
        }
    }
    None
}

fn is_modifier(name: &str) -> bool {
    matches!(name, "Shift" | "Control" | "Alt" | "Meta")
}

/// Maps an absolute desktop pixel coordinate `(px, py)` onto the Windows `MOUSEEVENTF_VIRTUALDESK`
/// 0..=65535 normalized range covering all monitors (including monitors with negative coordinates).
#[cfg(any(target_os = "windows", test))]
fn virtual_desktop_norm(px: i32, py: i32, vx: i32, vy: i32, vw: i32, vh: i32) -> (i32, i32) {
    let w = (vw - 1).max(1) as i64;
    let h = (vh - 1).max(1) as i64;
    let rel_x = (px as i64 - vx as i64).clamp(0, w);
    let rel_y = (py as i64 - vy as i64).clamp(0, h);
    let nx = ((rel_x * 65535 + w / 2) / w) as i32;
    let ny = ((rel_y * 65535 + h / 2) / h) as i32;
    (nx, ny)
}

#[cfg(target_os = "windows")]
fn move_mouse_virtual_desktop(px: i32, py: i32) -> Result<(), RemoteError> {
    use windows_sys::Win32::UI::{
        Input::KeyboardAndMouse::{
            INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_MOVE,
            MOUSEEVENTF_VIRTUALDESK, MOUSEINPUT, SendInput,
        },
        WindowsAndMessaging::{
            GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
            SM_YVIRTUALSCREEN,
        },
    };
    unsafe {
        let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
        if vw <= 0 || vh <= 0 {
            return Err(RemoteError::Backend(
                "could not read virtual desktop bounds".into(),
            ));
        }
        let (dx, dy) = virtual_desktop_norm(px, py, vx, vy, vw, vh);
        let input = INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx,
                    dy,
                    mouseData: 0,
                    dwFlags: MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        if SendInput(1, &input, std::mem::size_of::<INPUT>() as i32) != 1 {
            return Err(RemoteError::Backend(
                "SendInput failed for mouse move".into(),
            ));
        }
    }
    Ok(())
}

impl InputBackend for EnigoBackend {
    #[cfg(windows)]
    fn host_pointer(&mut self) -> Option<(i32, i32)> {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
            GetAsyncKeyState, VK_LBUTTON, VK_MBUTTON, VK_RBUTTON,
        };
        let held = [VK_LBUTTON, VK_MBUTTON, VK_RBUTTON]
            .iter()
            .enumerate()
            .any(|(i, vk)| {
                !self.buttons_down.contains(&(i as u8))
                    && unsafe { GetAsyncKeyState(*vk as i32) } < 0
            });
        let Ok(pos) = self.enigo.location() else {
            // Pause on an inaccessible desktop without reporting a position.
            return Some((i32::MIN, i32::MIN));
        };
        self.pointer
            .busy(pos, held, std::time::Instant::now())
            .then_some(pos)
    }

    fn set_display(&mut self, rect: Option<DisplayRect>) {
        self.display = rect.filter(|r| r.width > 0 && r.height > 0);
        #[cfg(windows)]
        {
            self.pointer = HostPointer::default();
        }
    }

    fn apply(&mut self, ev: &InputEvent) -> Result<(), RemoteError> {
        match ev {
            InputEvent::MouseMove { x, y } => {
                let (ox, oy, w, h) = match self.display {
                    Some(d) => (d.x, d.y, d.width, d.height),
                    None => {
                        let (w, h) = self.enigo.main_display().map_err(be)?;
                        (0, 0, w, h)
                    }
                };
                let (px, py) = DisplayRect {
                    x: ox,
                    y: oy,
                    width: w,
                    height: h,
                }
                .pixel(*x, *y);
                #[cfg(target_os = "windows")]
                {
                    move_mouse_virtual_desktop(px, py)?;
                    self.pointer.last = Some((px, py));
                    Ok(())
                }
                #[cfg(not(target_os = "windows"))]
                {
                    self.enigo.move_mouse(px, py, Coordinate::Abs).map_err(be)
                }
            }
            InputEvent::MouseButton { button, down } => {
                let (b, id) = match button {
                    Button::Left => (EButton::Left, 0u8),
                    Button::Middle => (EButton::Middle, 1),
                    Button::Right => (EButton::Right, 2),
                };
                if *down {
                    self.buttons_down.insert(id);
                } else if !self.buttons_down.remove(&id) {
                    return Ok(());
                }
                self.enigo
                    .button(
                        b,
                        if *down {
                            Direction::Press
                        } else {
                            Direction::Release
                        },
                    )
                    .map_err(be)
            }
            InputEvent::Scroll { dx, dy } => {
                if *dy != 0 {
                    self.enigo.scroll(*dy, Axis::Vertical).map_err(be)?;
                }
                if *dx != 0 {
                    self.enigo.scroll(*dx, Axis::Horizontal).map_err(be)?;
                }
                Ok(())
            }
            InputEvent::Key { key, code, down } => {
                let has_shortcut_mod = self.keys_down.contains("Control")
                    || self.keys_down.contains("Alt")
                    || self.keys_down.contains("Meta");
                let resolved = if has_shortcut_mod {
                    code.as_deref()
                        .and_then(shortcut_char_from_code)
                        .map(Key::Unicode)
                        .or_else(|| map_key(key))
                } else {
                    map_key(key)
                };
                let Some(k) = resolved else { return Ok(()) }; // unknown keys are ignored
                if let Key::Unicode(_) = k {
                    // Printable characters are sent as one click on key-down and nothing on key-up.
                    // When the character has no virtual key in the host's keyboard layout, enigo
                    // falls back to typing it as text for *both* Press and Release, which typed
                    // every character twice on Windows. Modifiers (Ctrl/Alt/Shift) are separate
                    // press/release events, so shortcuts like Ctrl+C still work.
                    return if *down {
                        self.enigo.key(k, Direction::Click).map_err(be)
                    } else {
                        Ok(())
                    };
                }
                if *down {
                    // Avoid redundant Press events when a modifier key auto-repeats.
                    if is_modifier(key) && self.keys_down.contains(key) {
                        return Ok(());
                    }
                    self.keys_down.insert(key.clone());
                } else if !self.keys_down.remove(key) {
                    return Ok(());
                }
                self.enigo
                    .key(
                        k,
                        if *down {
                            Direction::Press
                        } else {
                            Direction::Release
                        },
                    )
                    .map_err(be)
            }
        }
    }

    fn release_all(&mut self) {
        for k in std::mem::take(&mut self.keys_down) {
            if let Some(k) = map_key(&k) {
                let _ = self.enigo.key(k, Direction::Release);
            }
        }
        for id in std::mem::take(&mut self.buttons_down) {
            let b = match id {
                0 => EButton::Left,
                1 => EButton::Middle,
                _ => EButton::Right,
            };
            let _ = self.enigo.button(b, Direction::Release);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::virtual_desktop_norm;

    #[test]
    fn maps_virtual_desktop_across_negative_and_secondary_monitors() {
        // Two 1920x1080 monitors side-by-side: left monitor at [-1920..0), primary at [0..1920)
        // Virtual desktop: vx = -1920, vy = 0, vw = 3840, vh = 1080
        assert_eq!(virtual_desktop_norm(-1920, 0, -1920, 0, 3840, 1080), (0, 0));
        assert_eq!(
            virtual_desktop_norm(1919, 1079, -1920, 0, 3840, 1080),
            (65535, 65535)
        );
        // Center of left monitor (-960, 540) -> ~25% X, 50% Y
        let (lx, ly) = virtual_desktop_norm(-960, 540, -1920, 0, 3840, 1080);
        assert!((lx - 16388).abs() <= 20, "lx={lx}");
        assert!((ly - 32798).abs() <= 40, "ly={ly}");
        // Center of primary monitor (960, 540) -> ~75% X, 50% Y
        let (rx, ry) = virtual_desktop_norm(960, 540, -1920, 0, 3840, 1080);
        assert!((rx - 49164).abs() <= 20, "rx={rx}");
        assert!((ry - 32798).abs() <= 40, "ry={ry}");
    }
}
