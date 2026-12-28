//! Windows composites these live thumbnails directly onto the picker. No screen
//! frames, window pixels or audio are returned to JavaScript or the media pipeline.
use super::Display;

#[cfg_attr(not(windows), allow(dead_code))]
#[derive(serde::Deserialize)]
pub struct Tile {
    id: String,
    // Physical client pixels. The scroll area clips just the top or bottom.
    bounds: [i32; 4],
    clip: [i32; 2],
}

#[cfg(windows)]
use windows_sys::Win32::{
    Foundation::{RECT, SIZE},
    Graphics::Dwm::*,
    UI::WindowsAndMessaging::GetClientRect,
};

#[cfg(windows)]
struct Thumbnail(isize);

#[cfg(windows)]
impl Drop for Thumbnail {
    fn drop(&mut self) {
        unsafe {
            DwmUnregisterThumbnail(self.0);
        }
    }
}

#[derive(Default)]
pub(super) struct Layer {
    #[cfg(windows)]
    handles: std::collections::HashMap<String, Thumbnail>,
}

#[cfg(windows)]
fn fit(tile: &Tile, size: SIZE, client: RECT) -> Option<(RECT, RECT)> {
    let [x, y, w, h] = tile.bounds;
    if size.cx <= 0
        || size.cy <= 0
        || !(1..=4096).contains(&w)
        || !(1..=4096).contains(&h)
        || x < 0
        || x.checked_add(w)? > client.right
        || !(-4096..client.bottom).contains(&y)
    {
        return None;
    }
    let scale = (w as f64 / size.cx as f64).min(h as f64 / size.cy as f64);
    let width = ((size.cx as f64 * scale).round() as i32).max(1);
    let height = ((size.cy as f64 * scale).round() as i32).max(1);
    let left = x + (w - width) / 2;
    let top = y + (h - height) / 2;
    let dest = RECT {
        left,
        right: left + width,
        top: top.max(tile.clip[0]).max(0),
        bottom: (top + height).min(tile.clip[1]).min(client.bottom),
    };
    if dest.bottom <= dest.top {
        return None;
    }
    let to_source = |row: i32| ((row - top) as i64 * size.cy as i64 / height as i64) as i32;
    let src = RECT {
        left: 0,
        right: size.cx,
        top: to_source(dest.top),
        bottom: to_source(dest.bottom),
    };
    (src.bottom > src.top).then_some((dest, src))
}

impl Layer {
    pub(super) fn update(
        &mut self,
        picker: &tauri::WebviewWindow,
        choices: &[Display],
        tiles: Vec<Tile>,
    ) -> Vec<String> {
        #[cfg(not(windows))]
        {
            let _ = (picker, choices, tiles);
            Vec::new()
        }
        #[cfg(windows)]
        {
            let mut previous = std::mem::take(&mut self.handles);
            let Ok(hwnd) = picker.hwnd() else {
                return Vec::new();
            };
            let mut client = RECT::default();
            if unsafe { GetClientRect(hwnd.0, &mut client) } == 0 {
                return Vec::new();
            }
            for tile in tiles.into_iter().take(16) {
                if !choices.iter().any(|d| d.id == tile.id) {
                    continue;
                }
                let Some((source, _)) = super::window::target(&tile.id) else {
                    continue;
                };
                let handle = match previous.remove(&tile.id) {
                    Some(handle) => handle,
                    None => {
                        let mut raw = 0;
                        if unsafe { DwmRegisterThumbnail(hwnd.0, source, &mut raw) } < 0 {
                            continue;
                        }
                        Thumbnail(raw)
                    }
                };
                let mut size = SIZE::default();
                if unsafe { DwmQueryThumbnailSourceSize(handle.0, &mut size) } < 0 {
                    continue;
                }
                let Some((dest, src)) = fit(&tile, size, client) else {
                    continue;
                };
                let props = DWM_THUMBNAIL_PROPERTIES {
                    dwFlags: DWM_TNP_RECTDESTINATION
                        | DWM_TNP_RECTSOURCE
                        | DWM_TNP_VISIBLE
                        | DWM_TNP_OPACITY,
                    rcDestination: dest,
                    rcSource: src,
                    opacity: 255,
                    fVisible: 1,
                    fSourceClientAreaOnly: 0,
                };
                if unsafe { DwmUpdateThumbnailProperties(handle.0, &props) } >= 0 {
                    self.handles.insert(tile.id, handle);
                }
            }
            self.handles.keys().cloned().collect()
        }
    }
}

#[cfg(all(test, windows))]
#[test]
fn thumbnails_preserve_aspect_ratio_and_clip_scrolled_rows() {
    let mut tile = Tile {
        id: String::new(),
        bounds: [80, 60, 200, 120],
        clip: [100, 160],
    };
    let size = SIZE { cx: 1600, cy: 800 };
    let client = RECT {
        left: 0,
        top: 0,
        right: 400,
        bottom: 400,
    };
    let (dst, src) = fit(&tile, size, client).unwrap();
    assert_eq!(
        (dst.left, dst.top, dst.right, dst.bottom),
        (80, 100, 280, 160)
    );
    assert_eq!((src.top, src.bottom), (240, 720));
    tile.clip = [180, 400];
    assert!(fit(&tile, size, client).is_none());
    tile.bounds[0] = i32::MAX;
    assert!(fit(&tile, size, client).is_none());
}
