//! Lightweight native running-process scanner for game activity detection.
//! The game catalog and logos live on the Tiscord server; the desktop app only reports
//! executable names and, on opt-in, a fixed label for the foreground application.
use std::collections::HashSet;

#[derive(serde::Serialize)]
pub struct ActivityScan {
    processes: Vec<String>,
    foreground: Option<String>,
    detail: Option<&'static str>,
}

#[cfg(not(target_os = "windows"))]
pub fn scan_activity() -> ActivityScan {
    ActivityScan {
        processes: list_running_processes(),
        foreground: None,
        detail: None,
    }
}

#[cfg(target_os = "windows")]
pub fn list_running_processes() -> Vec<String> {
    scan_processes(false).processes
}

#[cfg(target_os = "windows")]
pub fn scan_activity() -> ActivityScan {
    scan_processes(true)
}

#[cfg(target_os = "windows")]
fn scan_processes(details: bool) -> ActivityScan {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, INVALID_HANDLE_VALUE},
        System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
            TH32CS_SNAPPROCESS,
        },
        UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId},
    };

    let mut out = HashSet::new();
    let mut scan = ActivityScan {
        processes: Vec::new(),
        foreground: None,
        detail: None,
    };
    // SAFETY: Standard Win32 Toolhelp32 snapshot iteration with zeroed struct and valid dwSize.
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE || snap.is_null() {
            return scan;
        }
        let mut pid = 0;
        let window = if details {
            GetForegroundWindow()
        } else {
            std::ptr::null_mut()
        };
        if !window.is_null() {
            GetWindowThreadProcessId(window, &mut pid);
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        if Process32FirstW(snap, &mut entry) != 0 {
            loop {
                let len = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                if len > 0 {
                    let name =
                        String::from_utf16_lossy(&entry.szExeFile[..len]).to_ascii_lowercase();
                    if pid != 0 && entry.th32ProcessID == pid {
                        // Only inspect titles for locally recognized executables. Neither the
                        // title nor any path is returned to the WebView.
                        if matches!(
                            name.as_str(),
                            "code.exe"
                                | "cs2.exe"
                                | "csgo.exe"
                                | "dota2.exe"
                                | "valorant-win64-shipping.exe"
                                | "leagueclientux.exe"
                                | "fortniteclient-win64-shipping.exe"
                                | "rocketleague.exe"
                                | "minecraft.windows.exe"
                                | "minecraft.exe"
                                | "overwatch.exe"
                                | "r5apex.exe"
                                | "tslgame.exe"
                                | "rainbowsix.exe"
                        ) {
                            let mut buf = [0u16; 1024];
                            let len = GetWindowTextW(window, buf.as_mut_ptr(), buf.len() as i32);
                            if len > 0 && GetForegroundWindow() == window {
                                scan.detail = window_detail(
                                    &name,
                                    &String::from_utf16_lossy(&buf[..len as usize]),
                                );
                            }
                        }
                        scan.foreground = Some(name.clone());
                    }
                    out.insert(name);
                }
                if Process32NextW(snap, &mut entry) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snap);
    }
    scan.processes = out.into_iter().collect();
    scan
}

#[cfg(any(test, target_os = "windows"))]
fn window_detail(exe: &str, title: &str) -> Option<&'static str> {
    let title = title.to_ascii_lowercase();
    if exe == "code.exe" {
        let file = title.split(" — ").next()?.split(" - ").next()?.trim();
        return Some(match file.rsplit_once('.')?.1 {
            "ts" | "tsx" | "mts" | "cts" => "TypeScript",
            "js" | "jsx" | "mjs" | "cjs" => "JavaScript",
            "py" | "pyi" => "Python",
            "rs" => "Rust",
            "go" => "Go",
            "c" => "C",
            "cpp" | "cc" | "cxx" | "hpp" => "C++",
            "cs" => "C#",
            "java" => "Java",
            "kt" | "kts" => "Kotlin",
            "swift" => "Swift",
            "dart" => "Dart",
            "php" => "PHP",
            "rb" => "Ruby",
            "lua" => "Lua",
            "html" | "htm" => "HTML",
            "css" | "scss" | "less" => "CSS",
            "vue" => "Vue",
            "svelte" => "Svelte",
            "sql" => "SQL",
            "json" | "jsonc" => "JSON",
            "md" | "mdx" => "Markdown",
            "yaml" | "yml" => "YAML",
            "sh" | "bash" => "Shell",
            "ps1" => "PowerShell",
            _ => return None,
        });
    }
    // Match explicit states only. A running launcher alone says nothing about a lobby.
    title
        .split(['|', '-', '—', ':', '[', ']', '(', ')'])
        .find_map(|part| match part.trim() {
            "lobby" | "in lobby" | "in the lobby" => Some("In lobby"),
            "matchmaking" | "searching for match" | "finding match" => Some("Matchmaking"),
            "in match" | "in a match" | "in game" | "match in progress" => Some("In a match"),
            "main menu" => Some("In the menu"),
            "spectating" => Some("Spectating"),
            "singleplayer" | "single player" => Some("Singleplayer"),
            "multiplayer" => Some("Multiplayer"),
            "practice" | "training" => Some("Practicing"),
            _ => None,
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_are_specific_and_do_not_contain_private_text() {
        assert_eq!(
            window_detail("code.exe", "● secret.TSX - client - Visual Studio Code"),
            Some("TypeScript")
        );
        assert_eq!(
            window_detail("code.exe", "main.rs — project — Code"),
            Some("Rust")
        );
        assert_eq!(
            window_detail("code.exe", "Welcome - private.ts - Code"),
            None
        );
        assert_eq!(window_detail("cs2.exe", "Counter-Strike 2"), None);
        assert_eq!(window_detail("cs2.exe", "Game - Lobby"), Some("In lobby"));
        assert_eq!(
            window_detail("cs2.exe", "Game | Matchmaking"),
            Some("Matchmaking")
        );
    }
}

#[cfg(target_os = "linux")]
pub fn list_running_processes() -> Vec<String> {
    let mut out = HashSet::new();
    if let Ok(entries) = std::fs::read_dir("/proc") {
        for entry in entries.flatten() {
            let fname = entry.file_name();
            if fname.to_string_lossy().chars().all(|c| c.is_ascii_digit())
                && let Ok(comm) = std::fs::read_to_string(entry.path().join("comm"))
            {
                let name = comm.trim().to_ascii_lowercase();
                if !name.is_empty() {
                    out.insert(name);
                }
            }
        }
    }
    out.into_iter().collect()
}

#[cfg(target_os = "macos")]
pub fn list_running_processes() -> Vec<String> {
    let mut out = HashSet::new();
    if let Ok(output) = std::process::Command::new("ps")
        .args(["-A", "-o", "comm="])
        .output()
    {
        for line in String::from_utf8_lossy(&output.stdout).lines() {
            if let Some(base) = line.trim().rsplit('/').next() {
                let name = base.to_ascii_lowercase();
                if !name.is_empty() {
                    out.insert(name);
                }
            }
        }
    }
    out.into_iter().collect()
}

#[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
pub fn list_running_processes() -> Vec<String> {
    Vec::new()
}
