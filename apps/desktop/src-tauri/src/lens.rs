//! Native, ephemeral Lens window. Never grant the remote site capture or generic HTTP access.
use crate::{main_window, servers, workspaces};
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState as KeyState};

pub const LABEL: &str = "lens";
#[derive(Clone, Copy)]
struct Anchor { x: i32, y: i32, width: u32, height: u32 }
static ANCHOR: Mutex<Option<Anchor>> = Mutex::new(None);
static BELOW: Mutex<Option<bool>> = Mutex::new(None);
static SELECTING: AtomicBool = AtomicBool::new(false);
static QUICK: AtomicBool = AtomicBool::new(false);
static QUICK_BOUND: AtomicBool = AtomicBool::new(false);
const QUICK_KEY: &str = if cfg!(target_os = "macos") { "Alt+Space" } else { "Control+Shift+Space" };
static SHORTCUTS: AtomicBool = AtomicBool::new(false);
static POINT: Mutex<Option<Child>> = Mutex::new(None);
static PENDING: Mutex<Option<Pending>> = Mutex::new(None);
static POINT_SCOPE: Mutex<Option<Active>> = Mutex::new(None);
static POINT_GENERATION: AtomicU64 = AtomicU64::new(0);

#[derive(Clone)]
struct Pending { region: Region, scope: Active, received: Instant, target_name: Option<String> }

fn enabled_value(value: Option<&str>) -> bool { value != Some("0") }

pub fn enabled() -> bool { enabled_value(std::env::var("ORBIT_LENS_DESKTOP").ok().as_deref()) }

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
    open_lens(app, false)
}

fn open_lens(app: AppHandle, quick: bool) -> Result<(), ()> {
    if let Some(window) = app.get_webview_window(LABEL) {
        let repeat = selector(&app).is_some() && window.is_visible().unwrap_or(false);
        window.show().map_err(|_| ())?;
        let _ = window.set_focus();
        if repeat && !quick {
            window.eval("window.dispatchEvent(new Event('orbit-select-region'))").map_err(|_| ())?;
        }
        return Ok(());
    }
    if PENDING.lock().unwrap_or_else(|e| e.into_inner()).is_none() {
        *ANCHOR.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
    QUICK.store(quick, Ordering::Release);
    let Ok(window) = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("lens.html".into()))
        .title("Orbit Lens")
        .inner_size(460., 580.)
        .min_inner_size(290., 46.)
        .decorations(selector(&app).is_none())
        .transparent(selector(&app).is_some())
        .shadow(selector(&app).is_none())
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
    point_reply("pause");
    window.on_window_event(|event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            point_reply("resume");
        }
    });
    // The local page invokes lens_region on mount. Do not place the
    // question window over the source application before the first selection.
    if selector(&app).is_some() && active(&app).is_some() {
        if quick {
            let _ = window.set_size(tauri::LogicalSize::new(350., 52.));
            let _ = window.center();
            window.show().map_err(|_| ())?;
            let _ = window.set_focus();
        }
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

fn bind_quick(app: &AppHandle) {
    let Ok(key) = QUICK_KEY.parse::<Shortcut>() else { return };
    let registered = app.global_shortcut().on_shortcut(key, |app, _, event| {
        if event.state() == KeyState::Pressed && !SELECTING.load(Ordering::Acquire) {
            let app = app.clone();
            std::thread::spawn(move || { let _ = open_lens(app, true); });
        }
    }).is_ok();
    QUICK_BOUND.store(registered, Ordering::Release);
}

fn pointing(value: &str) -> bool { matches!(value, "Point" | "Auto") }

fn install(app: &AppHandle, value: &str) -> Result<(), String> {
    let state = app.state::<ShortcutState>();
    let mut current = state.0.lock().map_err(|_| "shortcut")?;
    if value == current.0 && !current.1 {
        return if pointing(value) { start_point(app, value == "Auto") } else { Ok(()) };
    }
    // Register the replacement first. A conflict leaves the old binding intact.
    if pointing(value) {
        let switching = pointing(&current.0) && current.0 != value;
        if switching { stop_point(); }
        if let Err(error) = start_point(app, value == "Auto") {
            if switching { current.1 = start_point(app, current.0 == "Auto").is_err(); }
            return Err(error);
        }
    } else if !value.is_empty() {
        if !matches!(value, "Alt+Space" | "Alt+Shift+L" | "Alt+Shift+O" | "Control+Shift+Space" | "Control+Alt+L") {
            return Err("shortcut".into());
        }
        let key = value.parse::<Shortcut>().map_err(|_| "shortcut")?;
        let replacing_quick = value == QUICK_KEY && QUICK_BOUND.swap(false, Ordering::AcqRel);
        if replacing_quick { let _ = app.global_shortcut().unregister(QUICK_KEY); }
        let registration = app.global_shortcut()
            .on_shortcut(key, |app, _, event| {
                if event.state() == KeyState::Pressed {
                    show(app);
                }
            });
        if registration.is_err() {
            if replacing_quick { bind_quick(app); }
            return Err("shortcut".into());
        }
    }
    if !current.0.is_empty() && !pointing(&current.0)
        && app.global_shortcut().unregister(current.0.as_str()).is_err() {
        if !value.is_empty() && !pointing(value) {
            let _ = app.global_shortcut().unregister(value);
        } else if pointing(value) {
            stop_point();
        }
        return Err("shortcut".into());
    }
    if pointing(value) && SHORTCUTS.load(Ordering::Acquire) && !QUICK_BOUND.load(Ordering::Acquire) {
        bind_quick(app);
    }
    if pointing(&current.0) && !pointing(value) {
        if QUICK_BOUND.swap(false, Ordering::AcqRel) { let _ = app.global_shortcut().unregister(QUICK_KEY); }
        stop_point();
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
    let global = app.plugin(tauri_plugin_global_shortcut::Builder::new().build()).is_ok();
    if !global && selector(app).is_none() {
        conflict();
        return;
    }
    SHORTCUTS.store(global, Ordering::Release);
    let Ok(dir) = app.path().app_config_dir() else { return };
    let key = std::fs::read_to_string(dir.join("lens-shortcut")).unwrap_or_else(|_| {
        if selector(app).is_none() { String::new() }
        else if cfg!(any(target_os = "macos", target_os = "windows")) { "Point".into() }
        else { "Alt+Shift+L".into() }
    });
    if (!global && !pointing(key.trim())) || install(app, key.trim()).is_err() {
        conflict();
    }
}

#[tauri::command]
pub async fn lens_shortcut(app: AppHandle, webview: tauri::Webview, value: String) -> Result<(), String> {
    local(&webview)?;
    save_mode(&app, &value)
}

fn save_mode(app: &AppHandle, value: &str) -> Result<(), String> {
    static SAVING: Mutex<()> = Mutex::new(());
    let _guard = SAVING.lock().map_err(|_| "shortcut")?;
    if !SHORTCUTS.load(Ordering::Acquire) && !value.is_empty() && !pointing(value) {
        return Err("unsupported".into());
    }
    let previous = app.state::<ShortcutState>().0.lock().map_err(|_| "shortcut")?.0.clone();
    let dir = app.path().app_config_dir().map_err(|_| "shortcut")?;
    std::fs::create_dir_all(&dir).map_err(|_| "shortcut")?;
    install(app, value)?;
    if std::fs::write(dir.join("lens-shortcut"), value).is_err() {
        let _ = install(app, &previous);
        return Err("shortcut".into());
    }
    Ok(())
}

fn valid_color(color: &str) -> bool {
    color.len() == 7 && color.starts_with('#') && color.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
}

fn set_color(color: &str) {
    if valid_color(color) {
        point_reply(&serde_json::json!({"event":"color","color":color}).to_string());
    }
}

#[tauri::command]
pub async fn lens_color(webview: tauri::Webview, color: String) -> Result<(), String> {
    local(&webview)?;
    set_color(&color);
    Ok(())
}

// A site may request a mode change, never authorize it or access a capture.
pub fn site_mode(app: &AppHandle, org: &str, mode: &str, pt: bool, color: &str) -> &'static str {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
    static PROMPT: AtomicBool = AtomicBool::new(false);
    if !enabled() || selector(app).is_none() || !cfg!(any(target_os = "macos", target_os = "windows")) {
        return "unavailable";
    }
    let Some(before) = active(app).filter(|a| a.org == org) else { return "unavailable" };
    if mode == "read" {
        set_color(color);
        return match app.state::<ShortcutState>().0.lock() {
            Ok(state) if state.1 => "unavailable",
            Ok(state) if state.0 == "Auto" => "auto",
            Ok(state) if state.0.is_empty() => "off",
            Ok(_) => "manual",
            Err(_) => "unavailable",
        };
    }
    let (key, text) = match mode {
        "auto" => ("Auto", if pt { "Ativar o Lens em todos os aplicativos deste dispositivo enquanto o Orbit estiver aberto? Ao pausar o cursor, aparece um botão. Somente clicar nele captura a área. Revise antes de enviar." } else { "Enable Lens across apps on this device while Orbit is running? Pausing the pointer shows a button. Click it to capture an area. Review before sending." }),
        "manual" => ("Point", if pt { "Usar o Lens global apenas por atalho?" } else { "Use the global Lens shortcut only?" }),
        "off" => ("", if pt { "Desativar o Lens global neste dispositivo?" } else { "Turn off global Lens on this device?" }),
        _ => return "unavailable",
    };
    if PROMPT.swap(true, Ordering::AcqRel) { return "cancelled"; }
    let allowed = app.dialog().message(format!("{}\n\n{}", text, before.server))
        .title("Orbit Lens").buttons(MessageDialogButtons::OkCancel).blocking_show();
    let result = if !allowed || !enabled() || !active(app).is_some_and(|now| same_scope(&before, &now)) {
        "cancelled"
    } else if save_mode(app, key).is_err() {
        "unavailable"
    } else {
        set_color(color);
        match key { "Auto" => "auto", "Point" => "manual", _ => "off" }
    };
    PROMPT.store(false, Ordering::Release);
    result
}

#[derive(Clone, Serialize, PartialEq, Eq)]
pub(crate) struct Active {
    pub(crate) server: String,
    pub(crate) org: String,
    pub(crate) account: String,
    pub(crate) workspace: String,
    #[serde(skip)]
    pub(crate) user: String,
}

// Resolve the current remote view only against the trusted server list and cached account membership.
pub(crate) fn active(app: &AppHandle) -> Option<Active> {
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
    Some(Active { server, org, account: account.email, user: account.user_id, workspace })
}

#[tauri::command]
pub async fn lens_context(app: AppHandle, webview: tauri::Webview) -> Result<serde_json::Value, String> {
    local(&webview)?;
    let selected = active(&app);
    {
        let mut pending = PENDING.lock().map_err(|_| "position")?;
        if pending.as_ref().is_some_and(|p| p.received.elapsed() > Duration::from_secs(10)
            || !selected.as_ref().is_some_and(|scope| same_scope(scope, &p.scope))) {
            *pending = None;
            drop(pending);
            point_reply("dismiss");
        }
    }
    let (shortcut, conflict) = app.state::<ShortcutState>().0.lock().map_err(|_| "shortcut")?.clone();
    if selected.is_none() {
        if let Some(window) = app.get_webview_window(LABEL) {
            if !window.is_visible().unwrap_or(true) && !SELECTING.load(Ordering::Acquire) {
                let _ = window.show();
            }
        }
    }
    Ok(serde_json::json!({ "selected": selected, "shortcut": shortcut, "conflict": conflict, "direct": selector(&app).is_some(), "quick": QUICK.load(Ordering::Acquire), "quickBound": QUICK_BOUND.load(Ordering::Acquire) }))
}

pub(crate) fn selector(app: &AppHandle) -> Option<std::path::PathBuf> {
    let base = app.path().resource_dir().ok()?.join("lens");
    let relative = if cfg!(target_os = "macos") {
        if cfg!(target_arch = "x86_64") && base.join("OrbitLensIntel.app").is_dir() {
            ["OrbitLensIntel.app", "Contents", "MacOS", "OrbitLens"].as_slice()
        } else {
            ["OrbitLens.app", "Contents", "MacOS", "OrbitLens"].as_slice()
        }
    } else if cfg!(windows) {
        ["OrbitLens.exe"].as_slice()
    } else {
        ["OrbitLens"].as_slice()
    };
    let path = relative
        .iter()
        .fold(base, |path, part| path.join(part));
    path.is_file().then_some(path)
}

#[derive(Clone, Deserialize, Serialize)]
struct Region {
    x: i32, y: i32, width: u32, height: u32, png: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    source: Option<String>,
}

#[derive(Deserialize)]
struct PointMessage {
    event: String,
    x: Option<i32>,
    y: Option<i32>,
    width: Option<u32>,
    height: Option<u32>,
    png: Option<String>,
    source: Option<String>,
    #[serde(rename = "targetName")]
    target_name: Option<String>,
    #[serde(rename = "anchorWidth")]
    anchor_width: Option<u32>,
    #[serde(rename = "anchorHeight")]
    anchor_height: Option<u32>,
}

fn same_scope(a: &Active, b: &Active) -> bool {
    a.server == b.server && a.org == b.org && a.account == b.account && a.user == b.user
}

fn point_enabled(app: &AppHandle) -> bool {
    app.state::<ShortcutState>().0.lock().is_ok_and(|state| pointing(&state.0))
}

fn point_reply(command: &str) {
    if let Ok(mut daemon) = POINT.lock() {
        if let Some(input) = daemon.as_mut().and_then(|child| child.stdin.as_mut()) {
            let _ = writeln!(input, "{command}");
            let _ = input.flush();
        }
    }
}

fn start_point(app: &AppHandle, automatic: bool) -> Result<(), String> {
    if !cfg!(any(target_os = "macos", target_os = "windows")) {
        return Err("unsupported".into());
    }
    let mut daemon = POINT.lock().map_err(|_| "shortcut")?;
    if daemon.as_mut().is_some_and(|child| child.try_wait().ok().flatten().is_none()) {
        return Ok(());
    }
    let exe = selector(app).ok_or("unsupported")?;
    let mut child = Command::new(exe).arg("--point-daemon").args(automatic.then_some("--auto"))
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|_| "shortcut")?;
    let output = child.stdout.take().ok_or("shortcut")?;
    let app = app.clone();
    let paused = automatic && app.get_webview_window(LABEL).is_some();
    let generation = POINT_GENERATION.fetch_add(1, Ordering::AcqRel) + 1;
    std::thread::spawn(move || {
        let mut reader = BufReader::new(output);
        loop {
            let mut line = String::new();
            let Ok(read) = reader.read_line(&mut line) else { break };
            if read == 0 { break; }
            if POINT_GENERATION.load(Ordering::Acquire) != generation { break; }
            if line.len() > 4_001_024 { continue; }
            let Ok(message) = serde_json::from_str::<PointMessage>(&line) else { continue };
            if message.event == "release" {
                // Approval is per gesture and only while the original workspace is usable.
                let scope = (point_enabled(&app) && !SELECTING.load(Ordering::Acquire)).then(|| active(&app)).flatten();
                *POINT_SCOPE.lock().unwrap_or_else(|e| e.into_inner()) = scope.clone();
                point_reply(if scope.is_some() { "capture" } else { "cancel" });
                continue;
            }
            if message.event != "selection" { continue; }
            let (Some(x), Some(y), Some(width), Some(height), Some(png)) =
                (message.x, message.y, message.width, message.height, message.png) else { continue };
            let mut region = Region { x, y, width, height, png, source: message.source };
            if !point_enabled(&app) || region.width < 6 || region.height < 6
                || region.width > 2400 || region.height > 2400
                || region.width.saturating_mul(region.height) > 3_000_000
                || !region.png.starts_with("iVBORw0KGgo") || region.png.len() > 4_000_000
                || region.source.as_ref().is_some_and(|name| name.len() > 80) {
                continue;
            }
            // The position hint may describe a small item or just the pointer above a large crop.
            region.width = message.anchor_width.unwrap_or(width).clamp(1, 16384);
            region.height = message.anchor_height.unwrap_or(height).clamp(1, 16384);
            let Some(scope) = POINT_SCOPE.lock().unwrap_or_else(|e| e.into_inner()).take() else { continue };
            if !active(&app).is_some_and(|now| same_scope(&scope, &now)) {
                point_reply("dismiss");
                continue;
            }
            // On cold start the page consumes this on mount. An open window gets exactly one
            // static notification via open_window. No image or source name travels in the event.
            *PENDING.lock().unwrap_or_else(|e| e.into_inner()) =
                Some(Pending { region, scope, received: Instant::now(), target_name: message.target_name.map(|s| s.chars().take(70).collect()) });
            if open_window(app.clone()).is_err() {
                point_reply("dismiss");
                *PENDING.lock().unwrap_or_else(|e| e.into_inner()) = None;
            }
        }
    });
    if paused {
        if let Some(input) = child.stdin.as_mut() { let _ = writeln!(input, "pause"); }
    }
    *daemon = Some(child);
    Ok(())
}

fn stop_point() {
    POINT_GENERATION.fetch_add(1, Ordering::AcqRel);
    if let Ok(mut daemon) = POINT.lock() {
        if let Some(mut child) = daemon.take() {
            if let Some(mut input) = child.stdin.take() {
                let _ = writeln!(input, "quit");
            }
            let _ = child.kill();
        }
    }
    *PENDING.lock().unwrap_or_else(|e| e.into_inner()) = None;
    *POINT_SCOPE.lock().unwrap_or_else(|e| e.into_inner()) = None;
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

// Adapted from OpenMausBot electron/point-panels.mjs (Apache-2.0).
// Tauri reports physical pixels and has no HTML shadow inset. Keep the chosen side as chat grows.
fn card_bounds(
    anchor: Anchor, work: Anchor, width: u32, height: u32, scale: f64, side: Option<bool>,
) -> (i32, i32, bool) {
    let px = |n: f64| (n * scale).round() as i32;
    let margin = px(8.);
    let gap = px(6.);
    let left = work.x + margin;
    let top = work.y + margin;
    let right = work.x + work.width as i32 - margin;
    let bottom = work.y + work.height as i32 - margin;
    let after = anchor.y + anchor.height as i32 + gap;
    let before = anchor.y - gap - height as i32;
    let below = side.unwrap_or_else(|| after + px(620. * 0.6) <= bottom
        || (after + height as i32 <= bottom && anchor.y - work.y < px(240.)));
    let x = anchor.x.clamp(left, (right - width as i32).max(left));
    let y = (if below { after } else { before }).clamp(top, (bottom - height as i32).max(top));
    (x, y, below)
}

fn position_panel(app: &AppHandle, window: &tauri::WebviewWindow, r: Anchor) {
    let Ok(Some(screen)) = app.monitor_from_point(r.x as f64 + r.width as f64 / 2., r.y as f64 + r.height as f64 / 2.) else { return };
    let Ok(bounds) = window.outer_size() else { return };
    let area = screen.work_area();
    let work = Anchor { x: area.position.x, y: area.position.y, width: area.size.width, height: area.size.height };
    let mut side = BELOW.lock().unwrap_or_else(|e| e.into_inner());
    let (x, y, below) = card_bounds(r, work, bounds.width, bounds.height, screen.scale_factor(), *side);
    *side = Some(below);
    drop(side);
    let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
}

fn set_anchor(app: &AppHandle, window: &tauri::WebviewWindow, region: &Region) {
    let anchor = Anchor { x: region.x, y: region.y, width: region.width, height: region.height };
    *ANCHOR.lock().unwrap_or_else(|e| e.into_inner()) = Some(anchor);
    *BELOW.lock().unwrap_or_else(|e| e.into_inner()) = None;
    if !window.is_visible().unwrap_or(true) {
        let _ = window.set_size(tauri::LogicalSize::new(360., 216.));
    }
    position_panel(app, window, anchor);
}

// Only a bounded height can be requested. The native host owns position and monitor selection.
#[tauri::command]
pub async fn lens_fit(app: AppHandle, webview: tauri::Webview, height: u32, width: Option<u32>, dismiss: Option<bool>) -> Result<(), String> {
    local(&webview)?;
    if dismiss == Some(true) { point_reply("dismiss"); }
    let window = app.get_webview_window(LABEL).ok_or("closed")?;
    let Some(anchor) = *ANCHOR.lock().map_err(|_| "position")? else {
        if QUICK.load(Ordering::Acquire) {
            window.set_size(tauri::LogicalSize::new(width.unwrap_or(350).clamp(290, 460) as f64,
                height.clamp(46, 660) as f64)).map_err(|_| "size")?;
            let _ = window.center();
        }
        return Ok(());
    };
    let screen = app.monitor_from_point(anchor.x as f64, anchor.y as f64).map_err(|_| "display")?.ok_or("display")?;
    let scale = screen.scale_factor();
    let area = screen.work_area().size;
    let max_h = ((area.height as f64 / scale) - 64.).clamp(46., 660.);
    let max_w = (area.width as f64 / scale - 20.).clamp(290., 460.);
    let width = (width.unwrap_or(460) as f64).clamp(290., max_w);
    window.set_size(tauri::LogicalSize::new(width, (height as f64).clamp(46., max_h))).map_err(|_| "size")?;
    position_panel(&app, &window, anchor);
    Ok(())
}

#[tauri::command]
pub async fn lens_region(app: AppHandle, webview: tauri::Webview) -> Result<Option<serde_json::Value>, String> {
    local(&webview)?;
    let pending = PENDING.lock().map_err(|_| "position")?.take();
    if let Some(pending) = pending {
        let now = active(&app).ok_or("workspace")?;
        if pending.received.elapsed() > Duration::from_secs(10) || !same_scope(&pending.scope, &now) {
            return Err("workspace".into());
        }
        let window = app.get_webview_window(LABEL).ok_or("closed")?;
        set_anchor(&app, &window, &pending.region);
        window.show().map_err(|_| "closed")?;
        let _ = window.set_focus();
        return Ok(Some(serde_json::json!({
            "png": pending.region.png,
            "source": pending.region.source,
            "targetName": pending.target_name,
        })));
    }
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
    point_reply("dismiss");
    if was_visible { window.hide().map_err(|_| "window")?; }
    let result = tauri::async_runtime::spawn_blocking(move || select(exe)).await;
    if let Ok(Ok(Some(r))) = &result {
        set_anchor(&app, &window, r);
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
    Ok(result.map_err(|_| "selector")??.map(|r| serde_json::Value::String(r.png)))
}

// Only the bundled local page can supply a recording. Neither audio nor a file path reaches the server.
#[tauri::command]
pub async fn lens_transcribe(
    app: AppHandle, webview: tauri::Webview, language: String, audio: String,
) -> Result<String, String> {
    use base64::Engine;
    local(&webview)?;
    let scope = active(&app).ok_or("workspace")?;
    let exe = selector(&app).ok_or("unsupported")?;
    if !matches!(language.as_str(), "pt" | "en") || audio.len() > 2_560_000 {
        return Err("recording".into());
    }
    let samples = base64::engine::general_purpose::STANDARD.decode(audio).map_err(|_| "recording")?;
    if samples.is_empty() || samples.len() % 2 != 0 { return Err("recording".into()); }
    let text = tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let mut child = Command::new(exe).args(["--transcribe", &language])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
            .spawn().map_err(|_| "speech")?;
        let sent = child.stdin.take().ok_or("speech")?.write_all(&samples);
        let output = child.wait_with_output().map_err(|_| "speech")?;
        if sent.is_err() || !output.status.success() || output.stdout.len() > 24576 {
            return Err("speech".into());
        }
        let reply: serde_json::Value = serde_json::from_slice(&output.stdout).map_err(|_| "speech")?;
        Ok(reply["text"].as_str().ok_or("speech")?.chars().take(2000).collect())
    }).await.map_err(|_| "speech")??;
    if !active(&app).is_some_and(|now| same_scope(&scope, &now)) { return Err("workspace".into()); }
    Ok(text)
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
    point_reply("dismiss");
    *PENDING.lock().map_err(|_| "position")? = None;
    if let Some(window) = app.get_webview_window(LABEL) {
        window.destroy().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn point_modes_and_color_are_bounded() {
        assert!(pointing("Auto") && pointing("Point"));
        assert!(!pointing("") && !pointing("Alt+Space"));
        assert!(valid_color("#faA101"));
        for bad in ["red", "#abcdef\ncapture", "#fff", "#GGffee", "#00000000"] {
            assert!(!valid_color(bad));
        }
    }

    #[test]
    fn lens_is_available_by_default_and_has_an_explicit_kill_switch() {
        assert!(enabled_value(None));
        assert!(enabled_value(Some("1")));
        assert!(!enabled_value(Some("0")));
    }

    #[test]
    fn point_panel_uses_the_anchor_display_and_stays_on_its_side() {
        let work = Anchor { x: -1920, y: 0, width: 1920, height: 1080 };
        let spot = Anchor { x: -1800, y: 90, width: 230, height: 52 };
        assert_eq!(card_bounds(spot, work, 360, 216, 1., None), (-1800, 148, true));
        let bottom = Anchor { x: -50, y: 830, ..spot };
        assert_eq!(card_bounds(bottom, work, 360, 216, 1., None), (-368, 608, false));
        assert_eq!(card_bounds(bottom, work, 360, 450, 1., Some(false)), (-368, 374, false));
        let edge = Anchor { x: -1920, y: 80, ..spot };
        assert_eq!(card_bounds(edge, work, 540, 324, 1.5, None), (-1908, 141, true));
        assert_eq!(card_bounds(spot, work, 360, 460, 1., Some(false)), (-1800, 8, false));
    }

    #[test]
    fn placement_on_another_display() {
        assert_eq!(place(-1800, -1920, 1920, 700), -1776);
        assert_eq!(place(-30, -1920, 1920, 700), -754);
        assert_eq!(place(100, 0, 300, 400), 0);
    }
}
