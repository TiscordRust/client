//! Signed desktop updates from the active node or GitHub Releases.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_updater::{RemoteRelease, Update, UpdaterExt};
use tokio::sync::Mutex;
use url::Url;

const RELEASES_API: &str = "https://api.github.com/repos/TiscordRust/client/releases?per_page=15";
const STABLE_LATEST_JSON: &str =
    "https://github.com/TiscordRust/client/releases/latest/download/latest.json";

#[derive(Default)]
pub struct PendingUpdate(Mutex<Option<(Update, Option<reqwest::Client>)>>);

#[derive(Serialize, Clone)]
pub struct UpdateInfo {
    pub version: String,
    pub current_version: String,
    pub body: Option<String>,
    pub date: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct UpdateProgress {
    pub downloaded: u64,
    pub total: Option<u64>,
}

#[derive(Deserialize)]
struct GhRelease {
    draft: bool,
    prerelease: bool,
    assets: Vec<GhAsset>,
}

#[derive(Deserialize)]
struct GhAsset {
    name: String,
    browser_download_url: String,
}

async fn resolve_manifest_url(include_prerelease: bool) -> Url {
    if !include_prerelease {
        return Url::parse(STABLE_LATEST_JSON).expect("static url");
    }
    let client = reqwest::Client::builder()
        .user_agent("tiscord-desktop-updater")
        .timeout(Duration::from_secs(12))
        .build();
    if let Ok(client) = client
        && let Ok(resp) = client.get(RELEASES_API).send().await
        && resp.status().is_success()
        && let Ok(releases) = resp.json::<Vec<GhRelease>>().await
    {
        for rel in releases {
            if rel.draft || (!include_prerelease && rel.prerelease) {
                continue;
            }
            if let Some(asset) = rel.assets.into_iter().find(|a| a.name == "latest.json")
                && let Ok(u) = Url::parse(&asset.browser_download_url)
            {
                return u;
            }
        }
    }
    Url::parse(STABLE_LATEST_JSON).expect("static url")
}

const MAX_CATALOG: usize = 1024 * 1024;
const MAX_PACKAGE: usize = 512 * 1024 * 1024;

fn mirror_root(server: &str) -> Result<Url, String> {
    let url = Url::parse(server).map_err(|_| "Invalid update server")?;
    if url.scheme() != "https"
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Server updates require an HTTPS server without credentials".into());
    }
    url.join("/client-updates/").map_err(|e| e.to_string())
}

// Rebuild every URL locally. Never follow a server-supplied absolute URL, even
// if it appears in a different manifest format understood by the plugin.
fn localize(root: &Url, manifest: &mut Value) -> Result<RemoteRelease, String> {
    if manifest.get("url").is_some() || manifest.get("signature").is_some() {
        return Err("Expected a multi-platform release".into());
    }
    let platforms = manifest
        .get_mut("platforms")
        .and_then(Value::as_object_mut)
        .filter(|p| !p.is_empty())
        .ok_or("Missing update platforms")?;
    for asset in platforms.values_mut() {
        let path = asset["url"].as_str().ok_or("Missing update path")?;
        let url = root.join(path).map_err(|e| e.to_string())?;
        if !path.starts_with("files/")
            || !url.as_str().starts_with(root.as_str())
            || !url.path().starts_with("/client-updates/files/")
            || url.query().is_some()
            || url.fragment().is_some()
        {
            return Err("Invalid server update path".into());
        }
        asset["url"] = Value::String(url.to_string());
    }
    serde_json::from_value(manifest.clone()).map_err(|e| e.to_string())
}

async fn fetch(
    client: &reqwest::Client,
    url: Url,
    limit: usize,
    timeout: Duration,
    mut progress: impl FnMut(usize, Option<u64>),
) -> Result<Vec<u8>, String> {
    let mut res = client
        .get(url)
        .timeout(timeout)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if res.status() != reqwest::StatusCode::OK {
        return Err(format!("Update server returned {}", res.status()));
    }
    let total = res.content_length();
    if total.is_some_and(|n| n > limit as u64) {
        return Err("Update exceeds size limit".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| e.to_string())? {
        if chunk.len() > limit - bytes.len() {
            return Err("Update exceeds size limit".into());
        }
        bytes.extend_from_slice(&chunk);
        progress(chunk.len(), total);
    }
    Ok(bytes)
}

fn candidates(root: &Url, bytes: &[u8], include_prerelease: bool) -> Result<Vec<Value>, String> {
    let catalog: Vec<Value> =
        serde_json::from_slice(bytes).map_err(|_| "Invalid server update catalog")?;
    let mut candidates = Vec::new();
    for mut item in catalog {
        let release = localize(root, &mut item)?;
        if include_prerelease || release.version.pre.is_empty() {
            candidates.push((release.version, item));
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(candidates.into_iter().map(|(_, item)| item).collect())
}

async fn mirror_update(
    app: &AppHandle,
    server: &str,
    include_prerelease: bool,
) -> Result<(Option<Update>, reqwest::Client), String> {
    let root = mirror_root(server)?;
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let client = crate::network::http_client_builder(&crate::network::load_config(&dir))?
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let bytes = fetch(
        &client,
        root.join("releases.json").unwrap(),
        MAX_CATALOG,
        Duration::from_secs(8),
        |_, _| {},
    )
    .await?;
    let updater = app.updater().map_err(|e| e.to_string())?;
    let candidates = candidates(&root, &bytes, include_prerelease)?;
    for item in candidates {
        // restore_update selects the platform and enforces a signed version as
        // well as the embedded publisher key. A preview may lack this OS.
        match updater.restore_update(item) {
            Ok(update) => return Ok((update, client)),
            Err(
                tauri_plugin_updater::Error::TargetNotFound(_)
                | tauri_plugin_updater::Error::TargetsNotFound(_),
            ) => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("No server release for this platform and update channel".into())
}

#[tauri::command]
pub fn updater_current_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
pub async fn updater_check(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
    include_prerelease: bool,
    server: Option<String>,
) -> Result<Option<UpdateInfo>, String> {
    let mut slot = pending.0.lock().await;
    *slot = None;
    let (update, client) = if let Some(server) = server {
        let (update, client) = mirror_update(&app, &server, include_prerelease).await?;
        (update, Some(client))
    } else {
        let endpoint = resolve_manifest_url(include_prerelease).await;
        let updater = app
            .updater_builder()
            .endpoints(vec![endpoint])
            .map_err(|e| e.to_string())?
            .build()
            .map_err(|e| e.to_string())?;
        (updater.check().await.map_err(|e| e.to_string())?, None)
    };
    let info = update.as_ref().map(|u| UpdateInfo {
        version: u.version.clone(),
        current_version: u.current_version.clone(),
        body: u.body.clone(),
        date: u.date.map(|d| d.to_string()),
    });
    *slot = update.map(|update| (update, client));
    Ok(info)
}

#[tauri::command]
pub async fn updater_install(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<(), String> {
    let (update, client) = pending
        .0
        .lock()
        .await
        .take()
        .ok_or_else(|| "No pending update — check for updates first".to_string())?;

    let mut downloaded: u64 = 0;
    let app_progress = app.clone();
    let progress = move |chunk_len: usize, content_length| {
        downloaded = downloaded.saturating_add(chunk_len as u64);
        let _ = app_progress.emit(
            "updater-progress",
            UpdateProgress {
                downloaded,
                total: content_length,
            },
        );
    };
    let bytes = if let Some(client) = client {
        fetch(
            &client,
            update.download_url.clone(),
            MAX_PACKAGE,
            Duration::from_secs(1800),
            progress,
        )
        .await?
    } else {
        update
            .download(progress, || {})
            .await
            .map_err(|e| e.to_string())?
    };

    // Preserve whether the window was visible before the update so autostart's `--autostart`
    // flag (forwarded by the updater / restart) does not re-minimize an open window to tray.
    let config_dir = app.path().app_config_dir().ok();
    if let Some(w) = app.get_webview_window("main") {
        crate::window_state::persist_window(&app, &w, true);
        if let Some(dir) = config_dir.as_deref() {
            let visible = w.is_visible().unwrap_or(false);
            let minimized = w.is_minimized().unwrap_or(false);
            let _ = crate::window_state::save_post_update_visibility(dir, visible, minimized);
        }
    }

    // Tauri verifies the package signature and signed version before install.
    if let Err(e) = update.install(&bytes) {
        if let Some(dir) = config_dir.as_deref() {
            crate::window_state::clear_post_update_visibility(dir);
        }
        return Err(e.to_string());
    }

    // On Windows NSIS passive install the installer exits the app automatically;
    // on macOS/Linux (and as a fallback) restart explicitly into the new binary.
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn release(version: &str, path: &str) -> Value {
        json!({"version":version,"platforms":{"windows-x86_64":{"url":path,"signature":"preserved"}}})
    }

    #[test]
    fn restrict_server_and_packages_to_the_active_https_origin() {
        for server in [
            "http://chat.test",
            "file:///tmp/x",
            "https://user@chat.test",
            "https://chat.test/?key=x",
        ] {
            assert!(mirror_root(server).is_err());
        }
        let root = mirror_root("https://chat.test:9443").unwrap();
        for path in [
            "https://other.test/x",
            "//other.test/x",
            "files/%2e%2e/login",
            "files/app?token=secret",
        ] {
            assert!(localize(&root, &mut release("2.0.0", path)).is_err());
        }
        let mut item = release("2.0.0", "files/hash/Tiscord%20app.exe");
        let localized = localize(&root, &mut item).unwrap();
        assert_eq!(
            localized.download_url("windows-x86_64").unwrap().as_str(),
            "https://chat.test:9443/client-updates/files/hash/Tiscord%20app.exe"
        );
        assert_eq!(localized.signature("windows-x86_64").unwrap(), "preserved");
    }

    #[test]
    fn choose_latest_semver_with_channel_filter() {
        let root = mirror_root("https://node.test").unwrap();
        let data = serde_json::to_vec(&[
            release("0.9.9", "files/stable"),
            release("0.10.0-dev.1", "files/preview"),
        ])
        .unwrap();
        let stable = candidates(&root, &data, false).unwrap();
        assert_eq!(stable.len(), 1);
        assert_eq!(stable[0]["version"], "0.9.9");
        let preview = candidates(&root, &data, true).unwrap();
        assert_eq!(preview[0]["version"], "0.10.0-dev.1");
        assert_eq!(preview[1]["version"], "0.9.9");
    }
}
