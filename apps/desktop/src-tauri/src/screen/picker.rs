//! A separate bundled picker is the consent boundary. The chat webview can
//! request a choice, but cannot approve one or change its capture settings.
use super::{Display, Format, screen_displays};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tokio::sync::oneshot;

#[derive(Clone, serde::Deserialize, serde::Serialize)]
pub struct Choice {
    display: String,
    resolution: String,
    fps: u8,
    audio: bool,
}

struct Pending {
    id: String,
    displays: Vec<Display>,
    response: oneshot::Sender<Option<Choice>>,
}

struct Grant {
    id: String,
    selected: Display,
    choice: Choice,
    created: Instant,
}

#[derive(Default)]
pub struct Picker {
    pending: Mutex<Option<Pending>>,
    grant: Mutex<Option<Grant>>,
}

impl Picker {
    pub fn cancel(&self, id: Option<&str>) {
        let mut pending = self.pending.lock().unwrap_or_else(|e| e.into_inner());
        if pending
            .as_ref()
            .is_some_and(|p| id.is_none_or(|v| v == p.id))
        {
            pending.take();
        }
        let mut grant = self.grant.lock().unwrap_or_else(|e| e.into_inner());
        if grant.as_ref().is_some_and(|g| id.is_none_or(|v| v == g.id)) {
            grant.take();
        }
    }

    pub(super) fn take(&self, id: &str, display: &Display, format: Format) -> Result<(), String> {
        let mut slot = self.grant.lock().unwrap_or_else(|e| e.into_inner());
        let Some(g) = slot.as_ref().filter(|g| g.id == id) else {
            return Err("Choose a display before sharing.".into());
        };
        let mut expected = Format::fit(&g.selected, &g.choice.resolution, g.choice.fps)?;
        expected.audio = g.choice.audio;
        let valid = g.created.elapsed() < Duration::from_secs(30)
            && g.selected == *display
            && expected == format;
        slot.take();
        if valid {
            Ok(())
        } else {
            Err("Display selection changed or expired.".into())
        }
    }
}

fn label(id: &str) -> String {
    format!("share-{id}")
}

#[tauri::command]
pub async fn screen_pick(window: WebviewWindow, session: String) -> Result<Option<Choice>, String> {
    if window.label() != "main"
        || session.len() != 36
        || !session.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
    {
        return Err("Invalid share request".into());
    }
    let app = window.app_handle().clone();
    let state = app.state::<Picker>();
    let displays = screen_displays(app.clone())?;
    if displays.is_empty() {
        return Err("No desktop display available".into());
    }
    let (tx, rx) = oneshot::channel();
    {
        let mut slot = state.pending.lock().unwrap_or_else(|e| e.into_inner());
        if slot.is_some() {
            return Err("A picker is already open".into());
        }
        *slot = Some(Pending {
            id: session.clone(),
            displays,
            response: tx,
        });
    }
    let built =
        WebviewWindowBuilder::new(&app, label(&session), WebviewUrl::App("share.html".into()))
            .title("Share your screen · Tiscord")
            .inner_size(530., 560.)
            .min_inner_size(435., 460.)
            .center()
            .focused(true)
            .resizable(true)
            .on_navigation(|url| url.path() == "/share.html")
            .build();
    let picker = match built {
        Ok(w) => w,
        Err(e) => {
            state.cancel(Some(&session));
            return Err(e.to_string());
        }
    };
    let handle = app.clone();
    let id = session.clone();
    picker.on_window_event(move |ev| {
        if matches!(ev, WindowEvent::Destroyed) {
            let state = handle.state::<Picker>();
            let mut slot = state.pending.lock().unwrap_or_else(|e| e.into_inner());
            if slot.as_ref().is_some_and(|p| p.id == id) {
                slot.take();
            }
        }
    });
    let result = rx.await.unwrap_or(None);
    let _ = picker.destroy();
    Ok(result)
}

#[tauri::command]
pub fn screen_choices(
    window: WebviewWindow,
    state: State<'_, Picker>,
) -> Result<Vec<Display>, String> {
    let slot = state.pending.lock().unwrap_or_else(|e| e.into_inner());
    slot.as_ref()
        .filter(|p| label(&p.id) == window.label())
        .map(|p| p.displays.clone())
        .ok_or("Picker closed".into())
}

#[tauri::command]
pub fn screen_choose(
    window: WebviewWindow,
    state: State<'_, Picker>,
    choice: Option<Choice>,
) -> Result<(), String> {
    let mut slot = state.pending.lock().unwrap_or_else(|e| e.into_inner());
    let p = slot
        .as_ref()
        .filter(|p| label(&p.id) == window.label())
        .ok_or("Only the active picker may approve sharing")?;
    if let Some(c) = &choice
        && !c.display.is_empty()
    {
        let display = p
            .displays
            .iter()
            .find(|d| d.id == c.display)
            .ok_or("Invalid display")?;
        Format::fit(display, &c.resolution, c.fps)?;
        if c.audio && !display.audio {
            return Err("System sound unavailable".into());
        }
        *state.grant.lock().unwrap_or_else(|e| e.into_inner()) = Some(Grant {
            id: p.id.clone(),
            selected: display.clone(),
            choice: c.clone(),
            created: Instant::now(),
        });
    }
    if let Some(p) = slot.take() {
        let _ = p.response.send(choice);
    }
    Ok(())
}

#[tauri::command]
pub fn screen_cancel_pick(state: State<'_, Picker>, session: String) {
    state.cancel(Some(&session));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn grant_is_one_use_and_bound_to_audio_and_display() {
        let state = Picker::default();
        let display = Display {
            id: "1".into(),
            label: "Monitor".into(),
            width: 1920,
            height: 1080,
            audio: true,
        };
        let grant = || Grant {
            id: "s".into(),
            selected: display.clone(),
            created: Instant::now(),
            choice: Choice {
                display: "1".into(),
                resolution: "720p".into(),
                fps: 30,
                audio: false,
            },
        };
        let format = Format::fit(&display, "720p", 30).unwrap();
        *state.grant.lock().unwrap() = Some(grant());
        assert!(
            state
                .take(
                    "s",
                    &display,
                    Format {
                        audio: true,
                        ..format
                    }
                )
                .is_err()
        );
        assert!(state.take("s", &display, format).is_err());
        *state.grant.lock().unwrap() = Some(grant());
        assert!(
            state
                .take(
                    "s",
                    &Display {
                        id: "2".into(),
                        ..display.clone()
                    },
                    format
                )
                .is_err()
        );
        *state.grant.lock().unwrap() = Some(grant());
        assert!(state.take("s", &display, format).is_ok());
        assert!(state.take("s", &display, format).is_err());
    }
}
