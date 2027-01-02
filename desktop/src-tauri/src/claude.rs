use mew_agent::{
    agent_command, agent_probe, check_model, claude_args, end_process_tree, is_child_file,
    known_folders, mcp_json, package_tool, probe_plan_route, read_status, route_command,
    search_claude, start_binary, user_turn_line, AgentProbe, InstallSearch, KillOnClose,
    PlanRoute, Platform, PrivateFile,
};
use mew_bridge::{Caller, McpBridge};
use serde::Serialize;
use std::{
    env, fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStderr, ChildStdin, ChildStdout, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;

use crate::mcp::McpServerState;

const IDLE_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// The app's CLAUDE_START_FIX, word for word (model-select.test.ts reads this file);
/// no resend, for MODEL_FIX's reason (task 95).
const START_FIX: &str =
    "Claude Code failed to start. Restart MEW, and your next message starts it fresh.";

#[derive(Default)]
pub struct ClaudeState {
    child: Mutex<Option<RunningChild>>,
    /// One start at a time, so a start never ends or sweeps another start's child.
    starting: tokio::sync::Mutex<()>,
}

pub struct RunningChild {
    id: String,
    token: String,
    process: Child,
    /// Apart from the child lock, so a write that waits on a full pipe never holds up Stop.
    stdin: Arc<Mutex<ChildStdin>>,
    bridge: McpBridge,
    _config: PrivateFile,
    _voice: PrivateFile,
    last_used: Instant,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeSession {
    pub caller: Caller,
}

#[derive(Clone, Serialize)]
struct ClaudeLine {
    id: String,
    line: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeExit {
    id: String,
    code: Option<i32>,
    reason: String,
}

/// The owner's home folder. On Windows it is `USERPROFILE`, the folder the commands the
/// card shows name as `$env:USERPROFILE`.
fn home() -> Option<PathBuf> {
    #[cfg(windows)]
    let home = env::var_os("USERPROFILE").or_else(|| env::var_os("HOME"));
    #[cfg(not(windows))]
    let home = env::var_os("HOME").or_else(|| env::var_os("USERPROFILE"));
    home.filter(|home| !home.is_empty()).map(PathBuf::from)
}

/// Each probe looks again (task 314): MEW's PATH, then the folders Claude Code's installers
/// use, so an install made or moved while MEW runs is found on the owner's return.
fn search() -> (Option<PathBuf>, InstallSearch) {
    let platform = Platform::current();
    let path_folders: Vec<PathBuf> = env::var_os("PATH")
        .map(|path| env::split_paths(&path).collect())
        .unwrap_or_default();
    let home = home();
    let known = home
        .as_deref()
        .map(|home| known_folders(home, platform, |name| env::var_os(name).map(PathBuf::from)))
        .unwrap_or_default();
    let tool = if platform == Platform::Linux {
        package_tool(Path::is_file)
    } else {
        None
    };
    search_claude(&path_folders, &known, home.as_deref(), platform, tool)
}

fn output(path: &Path, args: &[&str]) -> Option<String> {
    let output = agent_command(path)
        .args(args)
        .stdin(Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn not_installed(search: InstallSearch) -> AgentProbe {
    AgentProbe {
        installed: false,
        path: None,
        version: None,
        supported: false,
        logged_in: false,
        auth_method: None,
        route: PlanRoute::AsIs,
        environment_key: false,
        environment_gateway: false,
        aside_method: None,
        search,
    }
}

fn probe(keys_aside: bool) -> AgentProbe {
    let (path, search) = search();
    let Some(path) = path else {
        return not_installed(search);
    };
    let version =
        output(&path, &["--version"]).and_then(|value| value.lines().next().map(str::to_string));
    // The sign-in is asked in the environment the plan child will get (task 195).
    let plan = probe_plan_route(&path, keys_aside, read_status);
    AgentProbe {
        search,
        ..agent_probe(&path, version, plan)
    }
}

/// The probe starts Claude Code two or three times (its version, then its sign-in on one route
/// or two); it runs on a blocking thread, never the main one.
async fn probe_off_main(keys_aside: bool) -> AgentProbe {
    tauri::async_runtime::spawn_blocking(move || probe(keys_aside))
        .await
        .unwrap_or_else(|_| not_installed(InstallSearch::default()))
}

/// `keys_aside` is the owner's choice in Settings to run Claude Code here on the plan with
/// the two credentials set aside (task 195); a webview that sends none has not chosen it.
#[tauri::command]
pub async fn claude_probe(keys_aside: Option<bool>) -> AgentProbe {
    probe_off_main(keys_aside.unwrap_or(false)).await
}

/// Ends the child and everything it started, revokes its token, then removes its files.
fn end_child(mut child: RunningChild) -> (String, Option<i32>) {
    let code = end_process_tree(&mut child.process);
    child.bridge.revoke_token(&child.token);
    (child.id.clone(), code)
}

fn take_child(state: &ClaudeState, id: &str) -> Option<RunningChild> {
    let mut current = state.child.lock().expect("Claude child lock");
    if current.as_ref().is_some_and(|child| child.id == id) {
        current.take()
    } else {
        None
    }
}

fn emit_exit(app: &AppHandle, id: &str, code: Option<i32>, reason: &str) {
    let _ = app.emit(
        "mew://claude-exit",
        ClaudeExit {
            id: id.to_string(),
            code,
            reason: reason.to_string(),
        },
    );
}

fn stop_matching(app: &AppHandle, id: &str, reason: &str) {
    let state = app.state::<ClaudeState>();
    let Some(child) = take_child(&state, id) else {
        return;
    };
    let (id, code) = end_child(child);
    emit_exit(app, &id, code, reason);
}

fn watch_stdout(app: AppHandle, id: String, stdout: impl std::io::Read + Send + 'static) {
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            let Ok(line) = line else {
                break;
            };
            if app
                .emit(
                    "mew://claude-line",
                    ClaudeLine {
                        id: id.clone(),
                        line,
                    },
                )
                .is_err()
            {
                break;
            }
        }
        stop_matching(&app, &id, "exit");
    });
}

fn watch_idle(app: AppHandle, id: String) {
    thread::spawn(move || loop {
        thread::sleep(Duration::from_secs(60));
        let state = app.state::<ClaudeState>();
        let (alive, expired) = state
            .child
            .lock()
            .expect("Claude child lock")
            .as_ref()
            .filter(|child| child.id == id)
            .map_or((false, false), |child| {
                (true, child.last_used.elapsed() >= IDLE_TIMEOUT)
            });
        if expired {
            stop_matching(&app, &id, "idle");
        }
        if !alive || expired {
            return;
        }
    });
}

/// Removes child files a crash left behind. Runs while no child is held, under the start lock.
fn sweep(directory: &Path) {
    let Ok(entries) = fs::read_dir(directory) else {
        return;
    };
    for entry in entries.flatten() {
        let leftover = entry.file_name().to_str().is_some_and(is_child_file)
            && entry.file_type().is_ok_and(|kind| kind.is_file());
        if leftover {
            let _ = fs::remove_file(entry.path());
        }
    }
}

struct StartPlan {
    binary: PathBuf,
    directory: PathBuf,
    port: u16,
    bridge: McpBridge,
    model: String,
    voice: String,
    web_search: bool,
    /// The route the probe chose; the child starts on it (task 195).
    route: PlanRoute,
}

struct Spawned {
    child: RunningChild,
    stdout: ChildStdout,
    stderr: ChildStderr,
}

fn spawn_child(
    plan: StartPlan,
    id: &str,
    token: &str,
    job: Option<&KillOnClose>,
) -> Result<Spawned, String> {
    let voice = PrivateFile::create(plan.directory.join(format!("voice-{id}.txt")), &plan.voice)
        .map_err(|error| error.to_string())?;
    let config = PrivateFile::create(
        plan.directory.join(format!("mcp-{id}.json")),
        &mcp_json(plan.port, token),
    )
    .map_err(|error| error.to_string())?;
    let args = claude_args(&plan.model, voice.path(), config.path(), plan.web_search)?;
    // The child starts on the route the probe chose and Settings names (task 195): without
    // ANTHROPIC_AUTH_TOKEN and ANTHROPIC_API_KEY only on WithoutKeys.
    let mut process = route_command(&plan.binary, plan.route)
        .args(args)
        .current_dir(&plan.directory)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    // On Windows, into MEW's job right after the spawn, so what it starts from then on is in
    // the job too: End task on MEW ends Claude Code and what it started (task 188).
    if let Some(job) = job {
        job.adopt(&process);
    }
    let (Some(stdin), Some(stdout), Some(stderr)) = (
        process.stdin.take(),
        process.stdout.take(),
        process.stderr.take(),
    ) else {
        end_process_tree(&mut process);
        return Err(START_FIX.into());
    };
    Ok(Spawned {
        child: RunningChild {
            id: id.to_string(),
            token: token.to_string(),
            process,
            stdin: Arc::new(Mutex::new(stdin)),
            bridge: plan.bridge,
            _config: config,
            _voice: voice,
            last_used: Instant::now(),
        },
        stdout,
        stderr,
    })
}

fn start_child(app: &AppHandle, plan: StartPlan) -> Result<ClaudeSession, String> {
    let state = app.state::<ClaudeState>();
    // One child at a time. End the one Rust still holds (a webview reload forgets it) before
    // any file is written, so its files go with it and never take the new child's.
    let previous = state.child.lock().expect("Claude child lock").take();
    if let Some(previous) = previous {
        let (id, code) = end_child(previous);
        emit_exit(app, &id, code, "replaced");
    }
    fs::create_dir_all(&plan.directory).map_err(|error| error.to_string())?;
    sweep(&plan.directory);

    let id = Uuid::new_v4().to_string();
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let caller = Caller {
        kind: "child".into(),
        id: id.clone(),
    };
    // Registered before the spawn, so every failure path below revokes a token that exists.
    let bridge = plan.bridge.clone();
    bridge.register_token(token.clone(), caller.clone());
    let Spawned {
        child,
        stdout,
        stderr,
    } = spawn_child(
        plan,
        &id,
        &token,
        app.state::<crate::ProcessJob>().0.as_ref(),
    )
    .inspect_err(|_| bridge.revoke_token(&token))?;
    // Starts are serialized and the previous child was taken above, so this is always None.
    let stray = state
        .child
        .lock()
        .expect("Claude child lock")
        .replace(child);
    if let Some(stray) = stray {
        let (stray_id, code) = end_child(stray);
        emit_exit(app, &stray_id, code, "replaced");
    }
    watch_stdout(app.clone(), id.clone(), stdout);
    thread::spawn(move || for _ in BufReader::new(stderr).lines() {});
    watch_idle(app.clone(), id);
    Ok(ClaudeSession { caller })
}

#[tauri::command]
pub async fn claude_start(
    app: AppHandle,
    mcp: tauri::State<'_, McpServerState>,
    state: tauri::State<'_, ClaudeState>,
    model: String,
    voice: String,
    web_search: bool,
    keys_aside: Option<bool>,
) -> Result<ClaudeSession, String> {
    check_model(&model)?;
    let _one_start = state.starting.lock().await;
    let probe = probe_off_main(keys_aside.unwrap_or(false)).await;
    let binary = start_binary(&probe)?;
    let (port, bridge) = {
        let server = mcp.0.lock().await;
        let Some(server) = server.as_ref() else {
            return Err(
                "Turn on Local tool server in Settings, and your next message uses it.".into(),
            );
        };
        (server.port(), server.bridge())
    };
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("claude");
    let plan = StartPlan {
        binary,
        directory,
        port,
        bridge,
        model,
        voice,
        web_search,
        route: probe.route,
    };
    let starter = app.clone();
    tauri::async_runtime::spawn_blocking(move || start_child(&starter, plan))
        .await
        .map_err(|_| START_FIX.to_string())?
}

fn send_line(app: &AppHandle, id: &str, line: &str) -> Result<(), String> {
    let stdin = {
        let state = app.state::<ClaudeState>();
        let mut current = state.child.lock().expect("Claude child lock");
        let child = current
            .as_mut()
            .filter(|child| child.id == id)
            .ok_or("Claude Code is not running; choose My plan to start it again.")?;
        child.last_used = Instant::now();
        Arc::clone(&child.stdin)
    };
    let mut stdin = stdin.lock().expect("Claude stdin lock");
    writeln!(stdin, "{line}").map_err(|error| error.to_string())?;
    stdin.flush().map_err(|error| error.to_string())
}

/// One owner turn: the webview sends the text, and the user line Claude Code reads is
/// built here (SEC 4), so nothing from the webview is written to the child's stdin as a
/// line of its own. Stop has its own command, with no payload.
#[tauri::command]
pub async fn claude_send(app: AppHandle, id: String, text: String) -> Result<(), String> {
    let line = user_turn_line(&text);
    tauri::async_runtime::spawn_blocking(move || send_line(&app, &id, &line))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn claude_stop(app: AppHandle, id: String) {
    let _ = tauri::async_runtime::spawn_blocking(move || stop_matching(&app, &id, "stop")).await;
}

pub fn kill_on_exit(app: &AppHandle) {
    let child = app
        .state::<ClaudeState>()
        .child
        .lock()
        .expect("Claude child lock")
        .take();
    if let Some(child) = child {
        end_child(child);
    }
}
