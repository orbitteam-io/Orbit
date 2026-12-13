//! Native, ephemeral Lens window. Never grant the remote site capture or generic HTTP access.
use crate::{main_window, servers, workspaces};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState as KeyState};

pub const LABEL: &str = "lens";
static SHORTCUTS: AtomicBool = AtomicBool::new(false);

pub fn enabled() -> bool {
    std::env::var("ORBIT_LENS_DESKTOP").as_deref() == Ok("1")
}

#[derive(Default)]
pub struct ShortcutState(Mutex<(String, bool)>);

fn local(page: &tauri::Webview) -> Result<(), String> {
    if !enabled() || page.label() != LABEL {
        return Err("Lens disabled".into());
    }
    Ok(())
}

pub fn show(app: &AppHandle) {
    if !enabled() {
        return;
    }
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    let app = app.clone();
    // WebView2 creation cannot block a menu or IPC callback.
    std::thread::spawn(move || {
        let Ok(window) = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("lens.html".into()))
            .title("Orbit Lens")
            .inner_size(510., 680.)
            .min_inner_size(320., 360.)
            .visible(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .on_navigation(|url| {
                let origin = url.origin().ascii_serialization();
                let asset = url.scheme() == "tauri" && url.host_str() == Some("localhost");
                let webview = matches!(origin.as_str(), "http://tauri.localhost" | "https://tauri.localhost");
                let dev = cfg!(debug_assertions) && origin == "http://localhost:1420";
                url.as_str() == "about:blank" || ((asset || webview || dev) && url.path() == "/lens.html")
            })
            .build()
        else {
            return;
        };
        if let Ok(point) = app.cursor_position() {
            if let Ok(Some(screen)) = app.monitor_from_point(point.x, point.y) {
                let origin = screen.position();
                let size = screen.size();
                if let Ok(bounds) = window.outer_size() {
                    let x = place(point.x as i32, origin.x, size.width, bounds.width);
                    let y = place(point.y as i32, origin.y, size.height, bounds.height);
                    let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
                }
            }
        }
        let _ = window.show();
        let _ = window.set_focus();
    });
}

// Window, cursor and monitor bounds share physical coordinates, including negative origins.
fn place(cursor: i32, origin: i32, extent: u32, window: u32) -> i32 {
    let max = (origin + extent as i32 - window as i32).max(origin);
    let near = if cursor + 24 <= max { cursor + 24 } else { cursor - 24 - window as i32 };
    near.clamp(origin, max)
}

fn install(app: &AppHandle, value: &str) -> Result<(), String> {
    let state = app.state::<ShortcutState>();
    let mut current = state.0.lock().map_err(|_| "shortcut")?;
    if value == current.0 && !current.1 {
        return Ok(());
    }
    // Register the replacement first. A conflict leaves the old binding intact.
    if !value.is_empty() {
        if !matches!(value, "Alt+Shift+L" | "Alt+Shift+O" | "Control+Shift+Space" | "Control+Alt+L") {
            return Err("shortcut".into());
        }
        let key = value.parse::<Shortcut>().map_err(|_| "shortcut")?;
        app.global_shortcut()
            .on_shortcut(key, |app, _, event| {
                if event.state() == KeyState::Pressed {
                    show(app);
                }
            })
            .map_err(|_| "shortcut")?;
    }
    if !current.0.is_empty() && app.global_shortcut().unregister(current.0.as_str()).is_err() {
        if !value.is_empty() {
            let _ = app.global_shortcut().unregister(value);
        }
        return Err("shortcut".into());
    }
    *current = (value.to_owned(), false);
    Ok(())
}

pub fn setup(app: &AppHandle) {
    if !enabled() {
        return;
    }
    let conflict = || {
        app.state::<ShortcutState>().0.lock().unwrap_or_else(|e| e.into_inner()).1 = true;
    };
    if app.plugin(tauri_plugin_global_shortcut::Builder::new().build()).is_err() {
        conflict();
        return;
    }
    SHORTCUTS.store(true, Ordering::Release);
    let Ok(dir) = app.path().app_config_dir() else { return };
    if let Ok(key) = std::fs::read_to_string(dir.join("lens-shortcut")) {
        if install(app, key.trim()).is_err() {
            conflict();
        }
    }
}

#[tauri::command]
pub async fn lens_shortcut(app: AppHandle, webview: tauri::Webview, value: String) -> Result<(), String> {
    local(&webview)?;
    if !SHORTCUTS.load(Ordering::Acquire) {
        return Err("unsupported".into());
    }
    install(&app, &value)?;
    let dir = app.path().app_config_dir().map_err(|_| "shortcut")?;
    std::fs::create_dir_all(&dir).map_err(|_| "shortcut")?;
    std::fs::write(dir.join("lens-shortcut"), value).map_err(|_| "shortcut".to_string())
}

#[derive(Serialize)]
struct Active {
    server: String,
    org: String,
    account: String,
    workspace: String,
}

// Resolve the current remote view only against the trusted server list and cached account membership.
fn active(app: &AppHandle) -> Option<Active> {
    if std::env::var("ORBIT_LOCAL_PROFILE").as_deref() == Ok("private") {
        return None;
    }
    let server = servers::get(app).current?;
    let url = app.get_webview(main_window::LABEL)?.url().ok()?;
    if url.origin().ascii_serialization() != server {
        return None;
    }
    let mut parts = url.path_segments()?;
    if parts.next()? != "org" {
        return None;
    }
    let org = parts.next()?.to_owned();
    if !workspaces::good_id(&org) {
        return None;
    }
    let listed = workspaces::list(app).into_iter().find(|s| s.server == server && s.signed_in)?;
    let account = listed.accounts.into_iter().find(|a| a.current)?;
    let workspace = account.orgs.into_iter().find(|o| o.id == org)?.name;
    Some(Active { server, org, account: account.email, workspace })
}

#[tauri::command]
pub async fn lens_context(app: AppHandle, webview: tauri::Webview) -> Result<serde_json::Value, String> {
    local(&webview)?;
    let selected = active(&app);
    let (shortcut, conflict) = app.state::<ShortcutState>().0.lock().map_err(|_| "shortcut")?.clone();
    Ok(serde_json::json!({ "selected": selected, "shortcut": shortcut, "conflict": conflict }))
}

#[tauri::command]
pub async fn lens_request(
    app: AppHandle,
    webview: tauri::Webview,
    server: String,
    org: String,
    account: String,
    body: Option<String>,
) -> Result<workspaces::SiteAnswer, String> {
    local(&webview)?;
    if body.as_ref().is_some_and(|b| b.len() > 5_000_000) {
        return Err("size".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let selected = active(&app).ok_or("signed_out")?;
        if selected.server != server || selected.org != org || selected.account != account {
            return Err("workspace changed".into());
        }
        let path = format!("/api/app/organizations/{org}/lens");
        let method = if body.is_some() { "POST" } else { "GET" };
        workspaces::session_request(&app, &server, method, &path, body.as_deref())
    })
    .await
    .map_err(|_| "session".to_string())?
}

#[tauri::command]
pub async fn lens_close(app: AppHandle, webview: tauri::Webview) -> Result<(), String> {
    local(&webview)?;
    if let Some(window) = app.get_webview_window(LABEL) {
        window.destroy().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn placement_on_another_display() {
        assert_eq!(place(-1800, -1920, 1920, 700), -1776);
        assert_eq!(place(-30, -1920, 1920, 700), -754);
        assert_eq!(place(100, 0, 300, 400), 0);
    }
}
