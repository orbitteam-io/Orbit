//! Native, ephemeral Lens window. Never grant the remote site capture or generic HTTP access.
use crate::{main_window, servers, workspaces};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState as KeyState};

pub const LABEL: &str = "lens";
#[derive(Clone, Copy)]
struct Anchor { x: i32, y: i32, width: u32, height: u32 }
static ANCHOR: Mutex<Option<Anchor>> = Mutex::new(None);
static SELECTING: AtomicBool = AtomicBool::new(false);
static SHORTCUTS: AtomicBool = AtomicBool::new(false);

pub fn enabled() -> bool {
    match std::env::var("ORBIT_LENS_DESKTOP").as_deref() {
        Ok(value) => value == "1",
        Err(_) => cfg!(feature = "lens-desktop"),
    }
}

#[derive(Default)]
pub struct ShortcutState(Mutex<(String, bool)>);

fn local(page: &tauri::Webview) -> Result<(), String> {
    if !enabled() || page.label() != LABEL {
        return Err("Lens disabled".into());
    }
    Ok(())
}

// The remote site cannot use the capture commands. It can request this local prompt for the
// current signed-in workspace. Recheck the page and account after the native prompt closes.
pub fn ask_open(app: &AppHandle, org: &str, pt: bool) -> &'static str {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
    static ASKING: AtomicBool = AtomicBool::new(false);
    if !enabled() {
        return "unavailable";
    }
    let Some(before) = active(app).filter(|a| a.org == org) else { return "unavailable" };
    if SELECTING.load(Ordering::Acquire) || ASKING.swap(true, Ordering::AcqRel) {
        return "cancelled";
    }
    let text = if pt {
        "Abrir o Orbit Lens para selecionar uma área da tela? Revise a seleção antes de enviar."
    } else {
        "Open Orbit Lens to select part of the screen? Review your selection before sending."
    };
    let allowed = app.dialog()
        .message(format!("{}\n\n{}", text, before.server))
        .title("Orbit Lens")
        .buttons(MessageDialogButtons::OkCancel)
        .blocking_show();
    let result = if !allowed || !enabled() || !active(app).is_some_and(|now|
        now.org == before.org && now.server == before.server && now.account == before.account
    ) {
        "cancelled"
    } else if open_window(app.clone()).is_ok() {
        "opened"
    } else {
        "unavailable"
    };
    ASKING.store(false, Ordering::Release);
    result
}

pub fn show(app: &AppHandle) {
    if !enabled() || SELECTING.load(Ordering::Acquire) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let _ = open_window(app);
    });
}

// WebView2 creation cannot block a menu or IPC callback. Both callers run on
// workers so the site can offer web Lens if the OS rejects the new window.
fn open_window(app: AppHandle) -> Result<(), ()> {
    if let Some(window) = app.get_webview_window(LABEL) {
        let repeat = selector(&app).is_some() && window.is_visible().unwrap_or(false);
        window.show().map_err(|_| ())?;
        let _ = window.set_focus();
        if repeat {
            window.eval("window.dispatchEvent(new Event('orbit-select-region'))").map_err(|_| ())?;
        }
        return Ok(());
    }
    *ANCHOR.lock().unwrap_or_else(|e| e.into_inner()) = None;
    let Ok(window) = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("lens.html".into()))
        .title("Orbit Lens")
        .inner_size(460., 580.)
        .min_inner_size(320., 176.)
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
        return Err(());
    };
    // The local page invokes lens_region on mount. Do not place the
    // question window over the source application before the first selection.
    if selector(&app).is_some() && active(&app).is_some() {
        return Ok(());
    }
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
    window.show().map_err(|_| ())?;
    let _ = window.set_focus();
    Ok(())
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
        if !matches!(value, "Alt+Space" | "Alt+Shift+L" | "Alt+Shift+O" | "Control+Shift+Space" | "Control+Alt+L") {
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
    let key = std::fs::read_to_string(dir.join("lens-shortcut")).unwrap_or_else(|_| {
        if selector(app).is_none() { String::new() }
        else if cfg!(target_os = "macos") { "Alt+Space".into() }
        else { "Alt+Shift+L".into() }
    });
    if install(app, key.trim()).is_err() {
        conflict();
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
    if selected.is_none() {
        if let Some(window) = app.get_webview_window(LABEL) {
            if !window.is_visible().unwrap_or(true) && !SELECTING.load(Ordering::Acquire) {
                let _ = window.show();
            }
        }
    }
    Ok(serde_json::json!({ "selected": selected, "shortcut": shortcut, "conflict": conflict, "direct": selector(&app).is_some() }))
}

fn selector(app: &AppHandle) -> Option<std::path::PathBuf> {
    let name = if cfg!(windows) { "OrbitLens.exe" } else { "OrbitLens" };
    let path = app.path().resource_dir().ok()?.join("lens").join(name);
    path.is_file().then_some(path)
}

#[derive(serde::Deserialize)]
struct Region {
    x: i32, y: i32, width: u32, height: u32, png: String,
}

fn select(exe: std::path::PathBuf) -> Result<Option<Region>, String> {
    use std::process::{Command, Stdio};
    let result = Command::new(exe).arg("--select")
        .stdin(Stdio::null()).stderr(Stdio::null()).output().map_err(|_| "selector")?;
    if !result.status.success() || result.stdout.len() > 4_001_024 {
        return Err("capture".into());
    }
    if result.stdout.is_empty() { return Ok(None); }
    let r: Region = serde_json::from_slice(&result.stdout).map_err(|_| "capture")?;
    if r.width < 6 || r.height < 6 || r.width > 2400 || r.height > 2400
        || r.width.saturating_mul(r.height) > 3_000_000
        || !r.png.starts_with("iVBORw0KGgo") || r.png.len() > 4_000_000 {
        return Err("capture".into());
    }
    Ok(Some(r))
}

fn beside(start: i32, length: u32, origin: i32, extent: u32, window: u32) -> (i32, bool) {
    let end = start.saturating_add(length as i32).saturating_add(12);
    let last = (origin + extent as i32 - window as i32).max(origin);
    let before = start.saturating_sub(window as i32 + 12);
    if end <= last { (end.max(origin), true) }
    else if before >= origin { (before.min(last), true) }
    else if end.saturating_sub(last) < origin.saturating_sub(before) { (last, false) }
    else { (origin, false) }
}

fn position_panel(app: &AppHandle, window: &tauri::WebviewWindow, r: Anchor) {
    let Ok(Some(screen)) = app.monitor_from_point(r.x as f64, r.y as f64) else { return };
    let Ok(bounds) = window.outer_size() else { return };
    let area = screen.work_area();
    let origin = area.position;
    let size = area.size;
    let (side, fits) = beside(r.x, r.width, origin.x, size.width, bounds.width);
    let (below, vertical) = beside(r.y, r.height, origin.y, size.height, bounds.height);
    let align = |p: i32, o: i32, n: u32, w: u32| p.clamp(o, (o + n as i32 - w as i32).max(o));
    let (x, y) = if vertical || !fits {
        (align(r.x, origin.x, size.width, bounds.width), below)
    } else {
        (side, align(r.y, origin.y, size.height, bounds.height))
    };
    let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
}

// Only a bounded height can be requested. The native host owns position and monitor selection.
#[tauri::command]
pub async fn lens_fit(app: AppHandle, webview: tauri::Webview, height: u32) -> Result<(), String> {
    local(&webview)?;
    let window = app.get_webview_window(LABEL).ok_or("closed")?;
    let Some(anchor) = *ANCHOR.lock().map_err(|_| "position")? else {return Ok(())};
    let screen = app.monitor_from_point(anchor.x as f64, anchor.y as f64).map_err(|_| "display")?.ok_or("display")?;
    let scale = screen.scale_factor();
    let area = screen.work_area().size;
    let max_h = ((area.height as f64 / scale) - 64.).clamp(176., 660.);
    let width = (area.width as f64 / scale - 20.).clamp(320., 460.);
    window.set_size(tauri::LogicalSize::new(width, (height as f64).clamp(176., max_h))).map_err(|_| "size")?;
    position_panel(&app, &window, anchor);
    Ok(())
}

#[tauri::command]
pub async fn lens_region(app: AppHandle, webview: tauri::Webview) -> Result<Option<String>, String> {
    local(&webview)?;
    let exe = selector(&app).ok_or("unsupported")?;
    let window = app.get_webview_window(LABEL).ok_or("closed")?;
    let scope = active(&app).ok_or("workspace")?;
    if SELECTING.swap(true, Ordering::AcqRel) { return Err("busy".into()); }
    struct Guard;
    impl Drop for Guard {
        fn drop(&mut self) { SELECTING.store(false, Ordering::Release); }
    }
    let _guard = Guard;
    let was_visible = window.is_visible().unwrap_or(true);
    if was_visible { window.hide().map_err(|_| "window")?; }
    let result = tauri::async_runtime::spawn_blocking(move || select(exe)).await;
    if let Ok(Ok(Some(r))) = &result {
        let anchor = Anchor { x: r.x, y: r.y, width: r.width, height: r.height };
        *ANCHOR.lock().map_err(|_| "position")? = Some(anchor);
        position_panel(&app, &window, anchor);
    }
    if !was_visible && matches!(&result, Ok(Ok(None))) {
        return Ok(None);
    }
    window.show().map_err(|_| "closed")?;
    let _ = window.set_focus();
    let now = active(&app).ok_or("workspace")?;
    if scope.account != now.account || scope.org != now.org || scope.server != now.server {
        return Err("workspace".into());
    }
    Ok(result.map_err(|_| "selector")??.map(|r| r.png))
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
    fn anchor_in_physical_pixels() {
        assert_eq!(beside(-1800, 400, -1920, 1920, 440), (-1388, true));
        assert_eq!(beside(1580, 200, 0, 1920, 460), (1108, true));
        assert_eq!(beside(0, 800, 0, 800, 460).1, false);
    }

    #[test]
    fn placement_on_another_display() {
        assert_eq!(place(-1800, -1920, 1920, 700), -1776);
        assert_eq!(place(-30, -1920, 1920, 700), -754);
        assert_eq!(place(100, 0, 300, 400), 0);
    }
}
