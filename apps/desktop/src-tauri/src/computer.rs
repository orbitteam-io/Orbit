//! Only the trusted desktop initiates observation. The site can request a task,
//! never issue input events, choose a screen rectangle or read a captured frame.
use crate::{
    lens::{self, Active},
    workspaces,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

struct Session {
    key: String,
    agent_id: String,
    state: String,
    result: String,
    steps: usize,
    actions: Vec<String>,
    stop: Arc<AtomicBool>,
    live: bool,
    once: bool,
}
static SESSION: Mutex<Option<Session>> = Mutex::new(None);
static ASKING: AtomicBool = AtomicBool::new(false);
static REVOKED: AtomicU64 = AtomicU64::new(0);

pub fn checked(v: &Value, org: &str) -> Result<Value, String> {
    let op = v["op"].as_str().ok_or("operation")?;
    let mut out = json!({"kind":"computerUse","orgId":org,"op":op,"pt":v["pt"]==true});
    match op {
        "status" | "allow" | "off" | "stop" => {}
        "start" => {
            let agent = v["agentId"]
                .as_str()
                .filter(|s| workspaces::good_id(s))
                .ok_or("agent")?;
            let goal = v["goal"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.chars().count() <= 1600 && !s.contains('\0'))
                .ok_or("goal")?;
            out["agentId"] = json!(agent);
            out["goal"] = json!(goal);
            if v["once"] == true {
                out["once"] = json!(true);
            }
        }
        _ => return Err("operation".into()),
    }
    Ok(out)
}

fn grant_key(scope: &Active) -> String {
    let bytes = serde_json::to_vec(&(&scope.server, &scope.org, &scope.user)).unwrap();
    format!("{:x}", Sha256::digest(bytes))
}
fn grant_path(app: &AppHandle, key: &str) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|_| "profile")?
        .join("computer-use-v1")
        .join(key))
}
fn allowed(app: &AppHandle, key: &str) -> bool {
    grant_path(app, key).is_ok_and(|path| fs::read_to_string(path).is_ok_and(|s| s == key))
}
fn authorized(app: &AppHandle, key: &str, stop: &AtomicBool) -> bool {
    let Ok(guard) = SESSION.lock() else {
        return false;
    };
    guard.as_ref().is_some_and(|s| {
        s.key == key
            && s.live
            && std::ptr::eq(s.stop.as_ref(), stop)
            && !stop.load(Ordering::Acquire)
            && (s.once || allowed(app, key))
    })
}

fn same(app: &AppHandle, scope: &Active) -> bool {
    lens::enabled() && lens::active(app).as_ref() == Some(scope)
}
pub fn shutdown() {
    REVOKED.fetch_add(1, Ordering::AcqRel);
    if let Some(s) = SESSION.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        s.stop.store(true, Ordering::Release);
    }
}

fn ui(key: &str, grant: bool, available: bool) -> Value {
    let guard = SESSION.lock().unwrap_or_else(|e| e.into_inner());
    let mut out = json!({"allowed":grant,"available":available,"state":"idle","running":false,"steps":0,"result":""});
    if let Some(s) = guard.as_ref() {
        if s.key == key {
            out["agentId"] = json!(s.agent_id);
            out["state"] = json!(s.state);
            out["running"] = json!(s.live);
            out["result"] = json!(s.result);
            out["steps"] = json!(s.steps);
            out["actions"] = json!(s.actions);
        } else if s.live {
            out["state"] = json!("busy");
        }
    }
    out
}
fn confirm(app: &AppHandle, scope: &Active, pt: bool, once: bool) -> bool {
    let message = match (pt, once) {
        (true,true) => "Permitir o controle deste computador somente nesta tarefa? O Orbi poderá ver a área escolhida e usar o mouse e o teclado. A seleção vai para o seu plano de IA. Clique em Parar para retomar o controle.",
        (true,false) => "Permitir o controle deste computador? Os Orbis poderão ver a área escolhida e usar o mouse e o teclado. A seleção vai para o seu plano de IA. O Orbit lembrará sua escolha neste dispositivo, conta e workspace. Clique em Parar ou desative em Computer use.",
        (false,true) => "Allow control for this task only? Your Orbi can see the area you select and use your mouse and keyboard. Selections go to your AI plan. Press Stop to take back control.",
        (false,false) => "Allow control of this computer? Orbis can see the area you select and use your mouse and keyboard. Selections go to your AI plan. Orbit remembers this device, account and workspace. Press Stop or turn access off in Computer use.",
    };
    let yes = app
        .dialog()
        .message(format!(
            "{}\n{}\n{}\n\n{}",
            scope.server, scope.account, scope.workspace, message
        ))
        .title("Orbit · Computer use")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            (if pt { "Permitir" } else { "Allow" }).into(),
            (if pt { "Cancelar" } else { "Cancel" }).into(),
        ))
        .blocking_show();
    ASKING.store(false, Ordering::Release);
    yes
}

pub fn request(app: AppHandle, origin: String, r: Value) -> Result<Value, String> {
    let scope = lens::active(&app).ok_or("workspace")?;
    if scope.server != origin || scope.org != r["orgId"] || scope.user.is_empty() {
        return Err("workspace".into());
    }
    let key = grant_key(&scope);
    let path = grant_path(&app, &key)?;
    let exe = lens::selector(&app).filter(|_| lens::enabled());
    let pt = r["pt"] == true;
    let wayland = cfg!(target_os = "linux")
        && (std::env::var("XDG_SESSION_TYPE").unwrap_or_default() == "wayland"
            || std::env::var_os("WAYLAND_DISPLAY").is_some());
    // The Wayland pilot requires native Qt, the OS portal and PipeWire.
    // The helper verifies device grants, shortcut and focused window before input.
    let available = exe.is_some()
        && (!wayland
            || (cfg!(feature = "lens-desktop")
                && std::env::var_os("WAYLAND_DISPLAY").is_some()
                && std::env::var_os("DBUS_SESSION_BUS_ADDRESS").is_some()
                && std::path::Path::new("/usr/bin/gst-launch-1.0").is_file()));
    match r["op"].as_str() {
        Some("stop" | "off") => {
            let mut guard = SESSION.lock().map_err(|_| "session")?;
            if let Some(s) = guard.as_mut().filter(|s| s.key == key) {
                if s.live {
                    s.stop.store(true, Ordering::Release);
                    s.state = "stopping".into();
                }
                s.result.clear();
                if r["op"] == "off" {
                    s.actions.clear();
                    s.steps = 0;
                }
            }
            REVOKED.fetch_add(1, Ordering::AcqRel);
            if r["op"] == "off" {
                match fs::remove_file(path) {
                    Ok(()) => (),
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
                    _ => return Err("revoke".into()),
                }
            }
        }
        Some("allow") if available && !allowed(&app, &key) => {
            let revision = REVOKED.load(Ordering::Acquire);
            if ASKING.swap(true, Ordering::AcqRel) {
                return Err("busy".into());
            }
            let yes = confirm(&app, &scope, pt, false);
            if yes && same(&app, &scope) {
                let _guard = SESSION.lock().map_err(|_| "session")?;
                if revision == REVOKED.load(Ordering::Acquire) {
                    fs::create_dir_all(path.parent().unwrap()).map_err(|_| "grant")?;
                    fs::write(path, &key).map_err(|_| "grant")?;
                }
            }
        }
        Some("start") if available => {
            let once = r["once"] == true;
            let revision = REVOKED.load(Ordering::Acquire);
            if once {
                if ASKING.swap(true, Ordering::AcqRel) {
                    return Err("busy".into());
                }
                let yes = confirm(&app, &scope, pt, true);
                if !yes || !same(&app, &scope) {
                    return Ok(ui(&key, allowed(&app, &key), available));
                }
            }
            let stop = Arc::new(AtomicBool::new(false));
            {
                let mut guard = SESSION.lock().map_err(|_| "session")?;
                if guard.as_ref().is_some_and(|s| s.live)
                    || (!once && !allowed(&app, &key))
                    || REVOKED.load(Ordering::Acquire) != revision
                {
                    return Err("denied".into());
                }
                *guard = Some(Session {
                    key: key.clone(),
                    agent_id: r["agentId"].as_str().ok_or("agent")?.to_owned(),
                    state: "connecting".into(),
                    steps: 0,
                    actions: Vec::new(),
                    result: String::new(),
                    stop: stop.clone(),
                    live: true,
                    once,
                });
            }
            let host = app.clone();
            thread::spawn(move || {
                let outcome = run(&host, &scope, r, exe.unwrap(), stop.clone());
                let mut guard = SESSION.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(s) = guard.as_mut() {
                    s.live = false;
                    if stop.load(Ordering::Acquire) {
                        s.state = "stopped".into();
                        s.result.clear();
                    } else {
                        s.state = outcome.unwrap_or_else(|e| e).to_string();
                    }
                }
            });
        }
        Some("status" | "allow") => {}
        _ => return Err("unavailable".into()),
    }
    let mut status = ui(&key, allowed(&app, &key), available);
    status["wayland"] = json!(wayland);
    Ok(status)
}
fn api(
    app: &AppHandle,
    scope: &Active,
    stop: &AtomicBool,
    body: Option<Value>,
) -> Result<Value, &'static str> {
    if !same(app, scope) || !authorized(app, &grant_key(scope), stop) {
        return Err("stopped");
    }
    let path = format!("/api/app/organizations/{}/lens", scope.org);
    let reply = workspaces::session_request(
        app,
        &scope.server,
        if body.is_some() { "POST" } else { "GET" },
        &path,
        body.map(|v| v.to_string()).as_deref(),
    )
    .map_err(|_| "connection")?;
    if reply.status == 400 || reply.status == 422 {
        let problem = serde_json::from_str::<Value>(&reply.body).unwrap_or_default();
        let code = problem["code"]
            .as_str()
            .or_else(|| problem["error"]["code"].as_str());
        match code {
            Some("lens.plan_offline") => return Err("offline"),
            Some("lens.plan_busy") => return Err("planBusy"),
            _ => return Err("connection"),
        }
    }
    if reply.status == 409 {
        let problem: Value = serde_json::from_str(&reply.body).unwrap_or_default();
        if problem["code"] == "lens.plan_unavailable"
            || problem["error"]["code"] == "lens.plan_unavailable"
        {
            return Err("planBusy");
        }
        return Err("changed");
    }
    if reply.status != 200 {
        return Err("connection");
    }
    serde_json::from_str(&reply.body).map_err(|_| "connection")
}
// HTTP may still be billing upstream after Stop. Never wait for a late response
// to relinquish the controller or forward an old answer to the next session.
fn wait_answer<T>(
    rx: std::sync::mpsc::Receiver<Result<T, &'static str>>,
    stop: &AtomicBool,
    closed: &AtomicBool,
) -> Result<T, &'static str> {
    loop {
        if stop.load(Ordering::Acquire) || closed.load(Ordering::Acquire) {
            return Err("stopped");
        }
        match rx.recv_timeout(Duration::from_millis(50)) {
            Ok(value) if !stop.load(Ordering::Acquire) && !closed.load(Ordering::Acquire) => {
                return value
            }
            Ok(_) => return Err("stopped"),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
            Err(_) => return Err("connection"),
        }
    }
}
fn supervised_api(
    app: &AppHandle,
    scope: &Active,
    stop: &Arc<AtomicBool>,
    closed: &Arc<AtomicBool>,
    body: Option<Value>,
) -> Result<Value, &'static str> {
    let (tx, rx) = std::sync::mpsc::channel();
    let host = app.clone();
    let identity = scope.clone();
    let cancelled = stop.clone();
    let finished = closed.clone();
    thread::spawn(move || {
        if !cancelled.load(Ordering::Acquire) && !finished.load(Ordering::Acquire) {
            let _ = tx.send(api(&host, &identity, &cancelled, body));
        }
    });
    wait_answer(rx, stop, closed)
}
fn progress(state: &str, step: usize, result: &str) {
    if let Some(s) = SESSION.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        if !s.stop.load(Ordering::Acquire) && s.live {
            s.state = state.into();
            s.steps = step;
            if state == "working" {
                s.actions.push(result.into());
                s.result.clear();
            } else {
                s.result = result.chars().take(800).collect();
            }
        }
    }
}
fn run(
    app: &AppHandle,
    scope: &Active,
    r: Value,
    exe: std::path::PathBuf,
    stop: Arc<AtomicBool>,
) -> Result<&'static str, &'static str> {
    let closed = Arc::new(AtomicBool::new(false));
    let info = supervised_api(app, scope, &stop, &closed, None)?;
    let dest = destination(&info, &scope.account, &r)?;
    if stop.load(Ordering::Acquire) || !same(app, scope) {
        return Err("stopped");
    }
    // Only fixed local code and an inherited pipe. No runtime search paths or
    // provider keys from the host process belong in the selector environment.
    let mut command = Command::new(exe);
    for (name, _) in std::env::vars_os() {
        let upper = name.to_string_lossy().to_ascii_uppercase();
        if upper.contains("TOKEN")
            || upper.contains("SECRET")
            || upper.contains("PASSWORD")
            || upper.ends_with("_KEY")
            || upper.starts_with("PYTHON")
            || upper.starts_with("QT_") && upper.contains("PLUGIN")
        {
            command.env_remove(name);
        }
    }
    let mut child = command
        .arg("--computer-use")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "helper")?;
    let mut tx = child.stdin.take().ok_or("helper")?;
    let mut rx = BufReader::new(child.stdout.take().ok_or("helper")?);
    let ended = Arc::new(AtomicBool::new(false));
    let monitor = ended.clone();
    let exited = closed.clone();
    let cancel = stop.clone();
    let host = app.clone();
    let identity = scope.clone();
    let watcher = thread::spawn(move || {
        let started = Instant::now();
        while !monitor.load(Ordering::Acquire) {
            if cancel.load(Ordering::Acquire)
                || started.elapsed() > Duration::from_secs(600)
                || !same(&host, &identity)
                || !authorized(&host, &grant_key(&identity), &cancel)
            {
                cancel.store(true, Ordering::Release);
                break;
            }
            if child.try_wait().ok().flatten().is_some() {
                exited.store(true, Ordering::Release);
                return;
            }
            // Check cancellation frequently without querying the webview more often.
            for _ in 0..12 {
                if monitor.load(Ordering::Acquire) || cancel.load(Ordering::Acquire) {
                    break;
                }
                thread::sleep(Duration::from_millis(10));
            }
        }
        if child.try_wait().ok().flatten().is_none() {
            let _ = child.kill();
        }
        let _ = child.wait();
    });
    let outcome = exchange(
        &mut rx,
        &mut tx,
        &r,
        dest,
        info["advancedClicks"] == true,
        || !stop.load(Ordering::Acquire) && same(app, scope),
        |body| supervised_api(app, scope, &stop, &closed, Some(body)),
        progress,
    );
    ended.store(true, Ordering::Release);
    let _ = watcher.join();
    outcome
}

fn destination<'a>(
    info: &'a Value,
    account: &str,
    request: &Value,
) -> Result<&'a Value, &'static str> {
    if info["computerPlanOnly"] != true {
        return Err("update");
    }
    if info["work"] != true {
        return Err("connection");
    }
    if info["account"] != account {
        return Err("stopped");
    }
    let dest = info["agents"]
        .as_array()
        .and_then(|a| a.iter().find(|d| d["agentId"] == request["agentId"]))
        .ok_or("model")?;
    if dest["billing"] != "plan" {
        return Err("model");
    }
    Ok(dest)
}

fn exchange(
    mut rx: impl BufRead,
    mut tx: impl Write,
    r: &Value,
    dest: &Value,
    advanced_clicks: bool,
    current: impl Fn() -> bool,
    mut ask: impl FnMut(Value) -> Result<Value, &'static str>,
    mut progress: impl FnMut(&str, usize, &str),
) -> Result<&'static str, &'static str> {
    if !current() {
        return Err("stopped");
    }
    let mut previous: Vec<String> = vec![];
    progress("select", 0, "");
    writeln!(tx,"{}",json!({"agent":dest["name"],"model":dest["model"],"provider":dest["provider"],"goal":r["goal"],"pt":r["pt"]})).map_err(|_|"helper")?;
    loop {
        let mut line = String::new();
        let n = (&mut rx)
            .take(4_001_024)
            .read_line(&mut line)
            .map_err(|_| "helper")?;
        if n == 0 || !line.ends_with('\n') {
            return Err("helper");
        }
        if !current() {
            return Err("stopped");
        }
        let msg: Value = serde_json::from_str(&line).map_err(|_| "helper")?;
        let state = msg["event"].as_str().ok_or("helper")?;
        match state {
            "frame" => {
                if previous.len() >= 12 {
                    return Err("limit");
                }
                progress("thinking", previous.len(), "");
                let mut request = json!({
                    "mode":"computer","target":dest["target"],"question":r["goal"],
                    "previous":previous,"data":msg["data"]
                });
                if advanced_clicks && msg["advancedClicks"] == true {
                    request["advancedClicks"] = json!(true);
                }
                let answer = ask(request)?;
                if !current() {
                    return Err("stopped");
                }
                let action = answer["answer"].as_str().ok_or("model")?;
                writeln!(tx, "{}", json!({"proposal":action})).map_err(|_| "stopped")?;
            }
            "acted" => {
                // Only action names belong in the local activity list and request history.
                let op = msg["op"].as_str().ok_or("helper")?;
                if previous.len() >= 12
                    || !matches!(
                        op,
                        "click"
                            | "right_click"
                            | "double_click"
                            | "move"
                            | "drag"
                            | "key"
                            | "type"
                            | "wait"
                            | "scroll"
                    )
                {
                    return Err("invalid");
                }
                previous.push(op.into());
                progress("working", previous.len(), op);
            }
            "review" | "select" => progress(state, previous.len(), ""),
            "done" | "handoff" => {
                progress(state, previous.len(), msg["text"].as_str().unwrap_or(""));
                return Ok(if state == "done" { "done" } else { "handoff" });
            }
            "stopped" => return Ok("stopped"),
            "changed" => return Err("changed"),
            "accessibility" => return Err("accessibility"),
            "screenRecording" => return Err("screenRecording"),
            "permission" => return Err("permission"),
            "invalid" => return Err("invalid"),
            _ => return Err("helper"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn activity_only_carries_known_action_names() {
        for op in ["double_click", "type", "private contents"] {
            let event = json!({"event":"acted","op":op,"text":"never log this","x":123});
            let input = format!("{event}\n{}\n", json!({"event":"stopped"}));
            let mut seen = Vec::new();
            let result = exchange(
                input.as_bytes(),
                Vec::new(),
                &json!({}),
                &json!({}),
                true,
                || true,
                |_| panic!("unexpected network call"),
                |state, _, label| {
                    if state == "working" {
                        seen.push(label.to_string())
                    }
                },
            );
            if op == "private contents" {
                assert!(seen.is_empty());
                assert_eq!(result, Err("invalid"));
            } else {
                assert_eq!(seen, vec![op]);
                assert_eq!(result, Ok("stopped"));
            }
        }
    }

    #[test]
    fn extra_clicks_require_a_matching_server_and_selector() {
        for server in [false, true] {
            for selector in [false, true] {
                let frame = json!({"event":"frame","data":"test","advancedClicks":selector});
                let end = json!({"event":"done","text":"ok"});
                let input = format!("{frame}\n{end}\n");
                let result = exchange(
                    input.as_bytes(),
                    Vec::new(),
                    &json!({}),
                    &json!({}),
                    server,
                    || true,
                    |body| {
                        assert_eq!(body.get("advancedClicks").is_some(), server && selector);
                        Ok(json!({"answer":"sample"}))
                    },
                    |_, _, _| {},
                );
                assert_eq!(result, Ok("done"));
            }
        }
    }

    #[test]
    fn workspace_change_after_capture_discards_the_proposal() {
        let info = json!({"computerPlanOnly":true,"work":true,"account":"a","agents":[{"agentId":"test","target":"fixed","billing":"plan"}]});
        let r = checked(
            &json!({"op":"start","agentId":"test","goal":"sample"}),
            "org",
        )
        .unwrap();
        let mut paid = info.clone();
        paid["agents"][0]["billing"] = json!("api");
        assert_eq!(destination(&paid, "a", &r), Err("model"));
        let mut old = info.clone();
        old.as_object_mut().unwrap().remove("computerPlanOnly");
        assert_eq!(destination(&old, "a", &r), Err("update"));
        assert_eq!(destination(&info, "b", &r), Err("stopped"));
        assert_eq!(
            destination(&info, "a", &json!({"agentId":"other"})),
            Err("model")
        );
        let mut output = vec![];
        let current = AtomicBool::new(true);
        let result = exchange(
            &b"{\"event\":\"frame\",\"data\":\"sample\"}\n"[..],
            &mut output,
            &r,
            destination(&info, "a", &r).unwrap(),
            false,
            || current.load(Ordering::Acquire),
            |body| {
                assert_eq!(body["target"], "fixed");
                current.store(false, Ordering::Release);
                Ok(json!({"answer":"late"}))
            },
            |_, _, _| {},
        );
        assert_eq!(result, Err("stopped"));
        assert_eq!(String::from_utf8(output).unwrap().lines().count(), 1);
    }

    #[test]
    #[ignore = "requires the Bun workspace harness and an isolated Xvfb container"]
    fn workspace_x11() {
        // Only in the test binary. The Bun harness owns authentication and Docker.
        // The controller protocol below is the desktop's actual exchange loop.
        let input = std::io::stdin();
        let mut output = std::io::stdout();
        let mut header = String::new();
        input.read_line(&mut header).unwrap();
        let setup: Value = serde_json::from_str(&header).unwrap();
        let r = checked(&setup["request"], setup["orgId"].as_str().unwrap()).unwrap();
        let dest = destination(&setup["info"], "orbit-e2e@pilot.example", &r).unwrap();
        let mut states = vec![];
        let result = exchange(
            BufReader::new(input),
            &mut output,
            &r,
            dest,
            setup["info"]["advancedClicks"] == true,
            || true,
            |body| {
                // The harness returns one signed API response before any more helper events.
                println!("ORBIT_POST {body}");
                let mut answer = String::new();
                std::io::stdin()
                    .read_line(&mut answer)
                    .map_err(|_| "connection")?;
                serde_json::from_str(&answer).map_err(|_| "connection")
            },
            |phase, steps, _| states.push((phase.to_owned(), steps)),
        );
        assert_eq!(result, Ok("done"));
        assert_eq!(
            states
                .iter()
                .map(|(phase, steps)| (phase.as_str(), *steps))
                .collect::<Vec<_>>(),
            [
                ("select", 0),
                ("thinking", 0),
                ("review", 0),
                ("working", 1),
                ("thinking", 1),
                ("done", 1)
            ]
        );
    }

    #[test]
    fn stale_answers_are_never_forwarded() {
        for disconnect in [false, true] {
            let (tx, rx) = std::sync::mpsc::channel();
            let stop = AtomicBool::new(!disconnect);
            let closed = AtomicBool::new(disconnect);
            tx.send(Ok("late")).unwrap();
            assert_eq!(wait_answer(rx, &stop, &closed), Err("stopped"));
        }
        let (tx, rx) = std::sync::mpsc::channel();
        tx.send(Ok("current")).unwrap();
        assert_eq!(
            wait_answer(rx, &AtomicBool::new(false), &AtomicBool::new(false)),
            Ok("current")
        );
    }
    #[test]
    fn narrow_bridge() {
        let single = checked(
            &json!({"op":"start","agentId":"a","goal":"write","once":true}),
            "org",
        )
        .unwrap();
        assert_eq!(single["once"], true);
        assert!(checked(&json!({"op":"allow","once":true}), "org")
            .unwrap()
            .get("once")
            .is_none());
        let r=checked(&json!({"op":"start","goal":" write ","agentId":"a","data":"pixels","x":23,"allow":true}),"org").unwrap();
        assert_eq!(r["goal"], "write");
        assert!(r.get("data").is_none() && r.get("x").is_none() && r.get("allow").is_none());
        for op in ["type", "click", "capture", "shell"] {
            assert!(checked(&json!({"op":op}), "org").is_err());
        }
        assert!(checked(&json!({"op":"start","goal":" ","agentId":"a"}), "org").is_err());
    }
    #[test]
    fn access_is_scoped() {
        let mut a = Active {
            server: "https://example.org".into(),
            org: "org".into(),
            user: "u1".into(),
            account: "a".into(),
            workspace: "w".into(),
        };
        let key = grant_key(&a);
        a.user = "u2".into();
        assert_ne!(grant_key(&a), key);
        a.user = "u1".into();
        a.org = "org2".into();
        assert_ne!(grant_key(&a), key);
    }
}
