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
static ASKING: AtomicBool = AtomicBool::new(false);
static SAVING: Mutex<()> = Mutex::new(());
static SHORTCUTS: AtomicBool = AtomicBool::new(false);
static POINT: Mutex<Option<Child>> = Mutex::new(None);
static PENDING: Mutex<Option<Pending>> = Mutex::new(None);
static POINT_SCOPE: Mutex<Option<Active>> = Mutex::new(None);
static POINT_GENERATION: AtomicU64 = AtomicU64::new(0);

#[derive(Clone)]
struct Pending { region: Region, scope: Active, received: Instant }

pub fn enabled() -> bool {
    match std::env::var("ORBIT_LENS_DESKTOP").as_deref() {
        Ok(value) => value == "1",
        Err(_) => cfg!(feature = "lens-desktop"),
    }
}

#[derive(Default)]
pub struct ShortcutState(Mutex<(String, bool, Option<Active>)>);

fn local(page: &tauri::Webview) -> Result<(), String> {
    if !enabled() || page.label() != LABEL {
        return Err("Lens disabled".into());
    }
    Ok(())
}

// The remote site cannot use the capture commands. It can request this local prompt for the
// current signed-in workspace. Recheck the page and account after the native prompt closes.
pub fn ask_open(app: &AppHandle, origin: &str, org: &str, pt: bool) -> &'static str {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
    // Both site paths share a native prompt guard.
    if !enabled() {
        return "unavailable";
    }
    let Some(before) = site_scope(app, origin, org) else { return "unavailable" };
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
    let result = if !allowed || !enabled() || SELECTING.load(Ordering::Acquire)
        || !active(app).is_some_and(|now| same_scope(&before, &now)) {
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
    if PENDING.lock().unwrap_or_else(|e| e.into_inner()).is_none() {
        *ANCHOR.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
    let Ok(window) = WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("lens.html".into()))
        .title("Orbit Lens")
        .inner_size(460., 580.)
        .min_inner_size(320., 112.)
        .decorations(selector(&app).is_none())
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

fn pointing(value: &str) -> bool {
    matches!(value, "Point" | "Auto")
}

fn keyboard(value: &str) -> bool {
    !value.is_empty() && !pointing(value)
}

fn bind_key(app: &AppHandle, value: &str) -> Result<(), String> {
    if !SHORTCUTS.load(Ordering::Acquire)
        || !matches!(value, "Alt+Space" | "Alt+Shift+L" | "Alt+Shift+O" | "Control+Shift+Space" | "Control+Alt+L") {
        return Err("shortcut".into());
    }
    let key = value.parse::<Shortcut>().map_err(|_| "shortcut")?;
    app.global_shortcut()
        .on_shortcut(key, |app, _, event| {
            if event.state() == KeyState::Pressed { show(app); }
        })
        .map_err(|_| "shortcut".into())
}

// Only an absent preference may use the normal first-run default. Never restore
// automatic prompts from disk, including an old or manually edited preference.
fn preference(read: std::io::Result<String>, default: &str) -> Option<String> {
    match read {
        Ok(key) if key.trim() != "Auto" => Some(key.trim().to_owned()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Some(default.to_owned()),
        _ => None,
    }
}

fn replace_preference(
    path: &std::path::Path, value: &str,
    replace: impl FnOnce(&std::path::Path, &std::path::Path) -> std::io::Result<()>,
) -> std::io::Result<()> {
    use std::fs;
    if value == "Auto" {
        return Err(std::io::ErrorKind::InvalidInput.into());
    }
    match fs::symlink_metadata(path) {
        Ok(m) if !m.is_file() => return Err(std::io::ErrorKind::InvalidInput.into()),
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
        _ => (),
    }
    let mut nonce = [0u8; 8];
    getrandom::fill(&mut nonce).map_err(|_| std::io::ErrorKind::Other)?;
    let id = u64::from_ne_bytes(nonce);
    let tmp = path.with_file_name(format!(".lens-shortcut-{id:016x}.tmp"));
    let mut output = fs::OpenOptions::new().create_new(true).write(true).open(&tmp)?;
    let saved = output.write_all(value.as_bytes()).and_then(|_| output.sync_all());
    drop(output);
    let saved = saved.and_then(|_| replace(&tmp, path));
    if saved.is_err() { let _ = fs::remove_file(&tmp); }
    saved
}

fn persist(app: &AppHandle, value: &str) -> Result<(), String> {
    let dir = app.path().app_config_dir().map_err(|_| "shortcut")?;
    std::fs::create_dir_all(&dir).map_err(|_| "shortcut")?;
    replace_preference(&dir.join("lens-shortcut"), value, |a, b| std::fs::rename(a, b))
        .map_err(|_| "shortcut".into())
}

fn busy() -> bool {
    SELECTING.load(Ordering::Acquire)
        || PENDING.lock().map_or(true, |pending| pending.is_some())
        || POINT_SCOPE.lock().map_or(true, |scope| scope.is_some())
}

fn install(app: &AppHandle, value: &str, save: bool, site: Option<&Active>) -> Result<(), String> {
    if value == "Auto" && site.is_none() { return Err("unsupported".into()); }
    let state = app.state::<ShortcutState>();
    let mut current = state.0.lock().map_err(|_| "shortcut")?;
    if site.is_some() && (current.1 || keyboard(&current.0)) { return Err("shortcut".into()); }
    if value == current.0 && !current.1 && !pointing(value) {
        return if save { persist(app, value) } else { Ok(()) };
    }
    // Stage a new helper without touching the existing watcher. A failed or
    // incompatible candidate is dropped, even on a timeout or a scope change.
    let mut prepared = if pointing(value) {
        Some(prepare_point(app, value == "Auto", site.is_some())?)
    } else { None };
    if busy() || !enabled() || site.is_some_and(|a| !active(app).is_some_and(|now| same_scope(a, &now))) {
        return Err("cancelled".into());
    }
    let pause = app.get_webview_window(LABEL).is_some();
    let mut daemon = POINT.lock().map_err(|_| "shortcut")?;
    if let Some(watcher) = &mut prepared {
        watcher.arm(pause)?;
    }
    let new_key = keyboard(value) && value != current.0;
    let old_key = keyboard(&current.0) && value != current.0;
    if new_key { bind_key(app, value)?; }
    if old_key && app.global_shortcut().unregister(current.0.as_str()).is_err() {
        if new_key && app.global_shortcut().unregister(value).is_err() { current.1 = true; }
        return Err("shortcut".into());
    }
    // An automatic session never replaces the user's startup preference.
    if save && value != "Auto" && persist(app, value).is_err() {
        if old_key && bind_key(app, &current.0).is_err() { current.1 = true; }
        if new_key && app.global_shortcut().unregister(value).is_err() { current.1 = true; }
        return Err("shortcut".into());
    }
    let generation = POINT_GENERATION.fetch_add(1, Ordering::AcqRel) + 1;
    if let Some(old) = daemon.take() { retire(old); }
    let scope = if value == "Auto" { site.cloned() } else { None };
    *current = (value.to_owned(), false, scope.clone());
    if let Some(mut watcher) = prepared {
        *daemon = watcher.child.take();
        watch_point(app.clone(), watcher.reader.take().expect("prepared reader"), generation, scope);
    }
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
    let Ok(dir) = app.path().app_config_dir() else { conflict(); return };
    let default = if selector(app).is_none() { "" }
        else if cfg!(any(target_os = "macos", target_os = "windows")) { "Point" }
        else { "Alt+Shift+L" };
    let saved = std::fs::read_to_string(dir.join("lens-shortcut"));
    let Some(key) = preference(saved, default) else { conflict(); return };
    if install(app, &key, false, None).is_err() {
        conflict();
    }
}

#[tauri::command]
pub async fn lens_shortcut(app: AppHandle, webview: tauri::Webview, value: String) -> Result<(), String> {
    local(&webview)?;
    // Only the native confirmation below may turn on automatic prompts.
    if value == "Auto" {
        return Err("unsupported".into());
    }
    let _guard = SAVING.try_lock().map_err(|_| "shortcut busy")?;
    install(&app, &value, true, None)
}

fn site_scope(app: &AppHandle, origin: &str, org: &str) -> Option<Active> {
    active(app).filter(|a| a.server == origin && a.org == org && !a.user.is_empty())
}

fn mode_name(shortcut: &str, conflict: bool) -> &'static str {
    if conflict { return "unavailable"; }
    match shortcut {
        "Auto" => "auto",
        "Point" => "manual",
        "" => "off",
        // A custom keyboard binding belongs to the local settings, not the site's gesture picker.
        _ => "unavailable",
    }
}

fn current_mode(app: &AppHandle, site: &Active) -> &'static str {
    let state = app.state::<ShortcutState>();
    let Ok(current) = state.0.lock() else { return "unavailable" };
    if current.0 == "Auto" && !current.2.as_ref().is_some_and(|owner| same_scope(owner, site)) {
        return "unavailable";
    }
    let mode = mode_name(&current.0, current.1);
    if pointing(&current.0) {
        let Ok(mut daemon) = POINT.lock() else { return "unavailable" };
        if !daemon.as_mut().is_some_and(|child| matches!(child.try_wait(), Ok(None))) {
            return "unavailable";
        }
    }
    mode
}

// Requests from a site can never inject an input, select a region or authorize a capture.
pub fn site_mode(app: &AppHandle, origin: &str, org: &str, mode: &str, pt: bool) -> &'static str {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
    if !enabled() || !cfg!(any(target_os = "macos", target_os = "windows")) || selector(app).is_none() {
        return "unavailable";
    }
    let Some(before) = site_scope(app, origin, org) else { return "unavailable" };
    let _guard = match SAVING.try_lock() {
        Ok(guard) => guard,
        Err(_) => return "cancelled",
    };
    let current = current_mode(app, &before);
    if mode == "read" || current == "unavailable" {
        return current;
    }
    let (key, question) = match mode {
        "manual" => ("Point", if pt {
            "Usar o Lens em todos os aplicativos deste dispositivo somente pelo atalho de apontar e salvar essa preferência?"
        } else {
            "Use the Lens pointing shortcut only, across all apps on this device and save this preference?"
        }),
        "off" => ("", if pt {
            "Desativar o atalho global do Lens neste dispositivo e salvar essa preferência?"
        } else {
            "Turn off the global Lens shortcut on this device and save this preference?"
        }),
        "auto" => ("Auto", if pt {
            "Ativar o Lens nos aplicativos deste dispositivo para este workspace, apenas até encerrar o Orbit? Ao reiniciar, vale o atalho local anterior. Pausar o ponteiro exibe um botão. Clique para selecionar uma área. Revise antes de enviar."
        } else {
            "Enable Lens across apps on this device for this workspace until Orbit quits? Restarting restores your previous local shortcut. Pausing the pointer shows a button. Click to select an area. Review before sending."
        }),
        _ => return "unavailable",
    };
    if current == mode { return current; }
    if SELECTING.load(Ordering::Acquire) || ASKING.swap(true, Ordering::AcqRel) {
        return "cancelled";
    }
    let allowed = app.dialog()
        .message(format!("{}\n\n{}", question, before.server))
        .title("Orbit Lens")
        .buttons(MessageDialogButtons::OkCancel)
        .blocking_show();
    let result = if !allowed || !enabled() || SELECTING.load(Ordering::Acquire)
        || PENDING.lock().map_or(true, |pending| pending.is_some())
        || POINT_SCOPE.lock().map_or(true, |scope| scope.is_some())
        || !active(app).is_some_and(|now| same_scope(&before, &now)) {
        "cancelled"
    } else {
        match install(app, key, true, Some(&before)) {
            Ok(()) => current_mode(app, &before),
            Err(e) if e == "cancelled" => "cancelled",
            Err(_) => "unavailable",
        }
    };
    ASKING.store(false, Ordering::Release);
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
        }
    }
    let (shortcut, conflict, _) = app.state::<ShortcutState>().0.lock().map_err(|_| "shortcut")?.clone();
    if selected.is_none() {
        if let Some(window) = app.get_webview_window(LABEL) {
            if !window.is_visible().unwrap_or(true) && !SELECTING.load(Ordering::Acquire) {
                let _ = window.show();
            }
        }
    }
    Ok(serde_json::json!({ "selected": selected, "shortcut": shortcut, "conflict": conflict, "direct": selector(&app).is_some() }))
}

pub(crate) fn selector(app: &AppHandle) -> Option<std::path::PathBuf> {
    let name = if cfg!(windows) { "OrbitLens.exe" } else { "OrbitLens" };
    let path = app.path().resource_dir().ok()?.join("lens").join(name);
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
    #[serde(rename = "anchorWidth")]
    anchor_width: Option<u32>,
    #[serde(rename = "anchorHeight")]
    anchor_height: Option<u32>,
}

fn same_scope(a: &Active, b: &Active) -> bool {
    a.server == b.server && a.org == b.org && a.account == b.account && a.user == b.user
}

fn point_enabled(app: &AppHandle) -> bool {
    enabled() && app.state::<ShortcutState>().0.lock().is_ok_and(|state| !state.1 && pointing(&state.0))
}

fn point_reply(command: &str) {
    point_reply_for(command, POINT_GENERATION.load(Ordering::Acquire));
}

fn point_reply_for(command: &str, generation: u64) -> bool {
    let Ok(mut daemon) = POINT.lock() else { return false };
    if POINT_GENERATION.load(Ordering::Acquire) != generation { return false; }
    let Some(input) = daemon.as_mut().and_then(|child| child.stdin.as_mut()) else { return false };
    writeln!(input, "{command}").and_then(|_| input.flush()).is_ok()
}

fn retire(mut child: Child) {
    if let Some(mut input) = child.stdin.take() { let _ = writeln!(input, "quit"); }
    if child.kill().is_ok() { let _ = child.wait(); }
}

type PointOutput = BufReader<std::process::ChildStdout>;
struct Watcher {
    child: Option<Child>,
    reader: Option<PointOutput>,
    staged: bool,
}

impl Drop for Watcher {
    fn drop(&mut self) {
        if let Some(child) = self.child.take() { retire(child); }
    }
}

impl Watcher {
    fn arm(&mut self, pause: bool) -> Result<(), String> {
        let child = self.child.as_mut().ok_or("selector")?;
        if !matches!(child.try_wait(), Ok(None)) { return Err("selector".into()); }
        if self.staged {
            let tx = child.stdin.as_mut().ok_or("selector")?;
            if pause { writeln!(tx, "pause").map_err(|_| "selector")?; }
            writeln!(tx, "arm").map_err(|_| "selector")?;
            tx.flush().map_err(|_| "selector")?;
        }
        Ok(())
    }
}

fn announced(line: &str, automatic: bool) -> bool {
    let expected = if automatic { r#"{"event":"auto-ready"}"# } else { r#"{"event":"manual-ready"}"# };
    line.trim() == expected
}

fn prepare_point(app: &AppHandle, automatic: bool, staged: bool) -> Result<Watcher, String> {
    if !cfg!(any(target_os = "macos", target_os = "windows")) || (automatic && !staged) {
        return Err("unsupported".into());
    }
    let mut cmd = Command::new(selector(app).ok_or("unsupported")?);
    cmd.arg("--point-daemon");
    if staged { cmd.arg(if automatic { "--auto" } else { "--manual" }); }
    let child = cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|_| "shortcut")?;
    let mut watcher = Watcher { child: Some(child), reader: None, staged };
    let output = watcher.child.as_mut().and_then(|c| c.stdout.take()).ok_or("shortcut")?;
    let mut reader = BufReader::new(output);
    if staged {
        // A legacy helper may ignore unknown arguments. Demand a positive
        // acknowledgement on the blocking worker, never on native startup.
        let (ready, ack) = std::sync::mpsc::sync_channel(1);
        std::thread::spawn(move || {
            let mut first = String::new();
            if reader.read_line(&mut first).is_ok() && announced(&first, automatic) {
                let _ = ready.send(reader);
            }
        });
        reader = ack.recv_timeout(Duration::from_secs(5)).map_err(|_| "unsupported")?;
    }
    watcher.reader = Some(reader);
    Ok(watcher)
}

fn watch_point(app: AppHandle, mut reader: PointOutput, generation: u64, expected: Option<Active>) {
    std::thread::spawn(move || {
        loop {
            let mut line = String::new();
            let Ok(read) = reader.read_line(&mut line) else { break };
            if read == 0 { break; }
            if POINT_GENERATION.load(Ordering::Acquire) != generation { break; }
            if line.len() > 4_001_024 { continue; }
            let Ok(message) = serde_json::from_str::<PointMessage>(&line) else { continue };
            let _transition = match SAVING.try_lock() {
                Ok(g) => g,
                Err(_) if message.event == "preview" => {
                    point_reply_for("hide", generation);
                    continue;
                }
                Err(_) if message.event == "release" => {
                    point_reply_for("cancel", generation);
                    continue;
                }
                Err(_) => match SAVING.lock() { Ok(g) => g, Err(_) => break },
            };
            if POINT_GENERATION.load(Ordering::Acquire) != generation { break; }
            if message.event == "preview" {
                let ok = !ASKING.load(Ordering::Acquire) && !busy() && point_enabled(&app)
                    && app.get_webview_window(LABEL).is_none()
                    && expected.as_ref().is_some_and(|a| active(&app).is_some_and(|now| same_scope(a, &now)));
                point_reply_for(if ok { "preview" } else { "hide" }, generation);
                continue;
            }
            if message.event == "error" {
                *POINT_SCOPE.lock().unwrap_or_else(|e| e.into_inner()) = None;
                continue;
            }
            if message.event == "release" {
                // Approval is per gesture and only while the original workspace is usable.
                let scope = (point_enabled(&app) && !ASKING.load(Ordering::Acquire) && !busy())
                    .then(|| active(&app)).flatten()
                    .filter(|now| expected.as_ref().map_or(true, |a| same_scope(a, now)));
                *POINT_SCOPE.lock().unwrap_or_else(|e| e.into_inner()) = scope.clone();
                if !point_reply_for(if scope.is_some() { "capture" } else { "cancel" }, generation) {
                    *POINT_SCOPE.lock().unwrap_or_else(|e| e.into_inner()) = None;
                }
                continue;
            }
            if message.event != "selection" { continue; }
            let Some(scope) = POINT_SCOPE.lock().unwrap_or_else(|e| e.into_inner()).take() else { continue };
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
            if !active(&app).is_some_and(|now| same_scope(&scope, &now)) { continue; }
            // On cold start the page consumes this on mount. An open window gets exactly one
            // static notification via open_window. No image or source name travels in the event.
            *PENDING.lock().unwrap_or_else(|e| e.into_inner()) =
                Some(Pending { region, scope, received: Instant::now() });
            if open_window(app.clone()).is_err() {
                *PENDING.lock().unwrap_or_else(|e| e.into_inner()) = None;
            }
        }
    });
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
pub async fn lens_fit(app: AppHandle, webview: tauri::Webview, height: u32, width: Option<u32>) -> Result<(), String> {
    local(&webview)?;
    let window = app.get_webview_window(LABEL).ok_or("closed")?;
    let Some(anchor) = *ANCHOR.lock().map_err(|_| "position")? else {return Ok(())};
    let screen = app.monitor_from_point(anchor.x as f64, anchor.y as f64).map_err(|_| "display")?.ok_or("display")?;
    let scale = screen.scale_factor();
    let area = screen.work_area().size;
    let max_h = ((area.height as f64 / scale) - 64.).clamp(112., 660.);
    let max_w = (area.width as f64 / scale - 20.).clamp(320., 460.);
    let width = (width.unwrap_or(460) as f64).clamp(320., max_w);
    window.set_size(tauri::LogicalSize::new(width, (height as f64).clamp(112., max_h))).map_err(|_| "size")?;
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
    if !same_scope(&scope, &now) {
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
    fn only_missing_preferences_use_the_platform_default() {
        use std::io::ErrorKind;
        assert_eq!(preference(Err(ErrorKind::NotFound.into()), "Point").as_deref(), Some("Point"));
        for e in [ErrorKind::PermissionDenied, ErrorKind::InvalidData] {
            assert!(preference(Err(e.into()), "Point").is_none());
        }
        assert_eq!(preference(Ok("".into()), "Point").as_deref(), Some(""));
        assert!(preference(Ok("Auto\n".into()), "Point").is_none());
        assert_eq!(preference(Ok("Alt+Shift+L".into()), "Point").as_deref(), Some("Alt+Shift+L"));
    }

    #[test]
    fn a_failed_replace_preserves_the_previous_file_and_removes_the_candidate() {
        use std::fs;
        let mut nonce = [0u8; 8];
        getrandom::fill(&mut nonce).unwrap();
        let root = std::env::temp_dir().join(format!("orbit-lens-{:016x}", u64::from_ne_bytes(nonce)));
        fs::create_dir(&root).unwrap();
        let file = root.join("lens-shortcut");
        fs::write(&file, "Alt+Shift+L").unwrap();
        let failed = replace_preference(&file, "Point", |staged, destination| {
            assert_eq!(fs::read_to_string(staged).unwrap(), "Point");
            assert_eq!(fs::read_to_string(destination).unwrap(), "Alt+Shift+L");
            Err(std::io::ErrorKind::PermissionDenied.into())
        });
        assert!(failed.is_err());
        assert!(replace_preference(&file, "Auto", |_, _| panic!("automatic is session only")).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "Alt+Shift+L");
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
        replace_preference(&file, "", |a, b| fs::rename(a, b)).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "");
        fs::remove_file(file).unwrap();
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn a_legacy_selector_or_other_mode_cannot_confirm_automatic() {
        assert!(announced("{\"event\":\"auto-ready\"}\n", true));
        assert!(announced("{\"event\":\"manual-ready\"}\n", false));
        for line in ["", "{}", "{\"event\":\"manual-ready\"}", "{\"event\":\"release\"}"] {
            assert!(!announced(line, true));
        }
        assert!(!announced("{\"event\":\"auto-ready\"}", false));
    }

    #[test]
    fn global_modes_are_specific_and_never_replace_custom_shortcuts() {
        assert_eq!(mode_name("Point", false), "manual");
        assert_eq!(mode_name("Auto", false), "auto");
        assert_eq!(mode_name("", false), "off");
        assert_eq!(mode_name("Alt+Shift+L", false), "unavailable");
        assert_eq!(mode_name("Point", true), "unavailable");
        assert!(pointing("Auto") && pointing("Point"));
        assert!(!pointing("") && !pointing("Control+Alt+L"));
    }

    #[test]
    fn a_new_user_cannot_inherit_a_pending_lens_confirmation() {
        let a = Active {
            server: "https://example.org".into(), org: "org".into(), account: "test".into(),
            user: "u1".into(), workspace: "Synthetic".into(),
        };
        assert!(same_scope(&a, &a));
        assert!(!same_scope(&a, &Active { account: "test2".into(), ..a.clone() }));
        assert!(!same_scope(&a, &Active { user: "u2".into(), ..a.clone() }));
        assert!(!same_scope(&a, &Active { org: "other".into(), ..a.clone() }));
        assert!(!same_scope(&a, &Active { server: "https://other.invalid".into(), ..a.clone() }));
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
