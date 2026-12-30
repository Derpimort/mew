use mew_agent::{claude_args, mcp_json, version_is_supported, AgentProbe, AuthStatus, PrivateFile};
use mew_bridge::{Caller, McpBridge};
use serde::Serialize;
use std::{
    env, fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdin, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;

use crate::mcp::McpServerState;

const IDLE_TIMEOUT: Duration = Duration::from_secs(15 * 60);

#[derive(Default)]
pub struct ClaudeState(pub Mutex<Option<RunningChild>>);

pub struct RunningChild {
    id: String,
    token: String,
    process: Child,
    stdin: ChildStdin,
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

fn executable(path: &Path) -> bool {
    path.is_file()
}

fn path_candidates(directory: &Path) -> Vec<PathBuf> {
    #[cfg(windows)]
    let names = ["claude.exe", "claude.cmd", "claude.bat", "claude"];
    #[cfg(not(windows))]
    let names = ["claude"];
    names.iter().map(|name| directory.join(name)).collect()
}

fn resolve_claude() -> Option<PathBuf> {
    if let Some(path) = env::var_os("PATH") {
        for directory in env::split_paths(&path) {
            if let Some(found) = path_candidates(&directory)
                .into_iter()
                .find(|p| executable(p))
            {
                return Some(found);
            }
        }
    }
    let home = env::var_os("HOME").or_else(|| env::var_os("USERPROFILE"))?;
    path_candidates(&PathBuf::from(home).join(".local").join("bin"))
        .into_iter()
        .find(|path| executable(path))
}

fn command(path: &Path) -> Command {
    #[cfg(windows)]
    let mut process = {
        use std::os::windows::process::CommandExt;
        let batch = path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| {
                matches!(extension.to_ascii_lowercase().as_str(), "cmd" | "bat")
            });
        let mut command = if batch {
            let mut command = Command::new("cmd.exe");
            command.arg("/C").arg(path);
            command
        } else {
            Command::new(path)
        };
        command.creation_flags(0x0800_0000);
        command
    };
    #[cfg(not(windows))]
    let mut process = Command::new(path);
    process
}

fn output(path: &Path, args: &[&str]) -> Option<String> {
    let output = command(path).args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn probe() -> AgentProbe {
    let Some(path) = resolve_claude() else {
        return AgentProbe {
            installed: false,
            path: None,
            version: None,
            logged_in: false,
            auth_method: None,
        };
    };
    let version =
        output(&path, &["--version"]).and_then(|value| value.lines().next().map(str::to_string));
    let auth = output(&path, &["auth", "status", "--json"])
        .and_then(|value| serde_json::from_str::<AuthStatus>(&value).ok());
    AgentProbe {
        installed: true,
        path: Some(path.to_string_lossy().into_owned()),
        version,
        logged_in: auth.as_ref().is_some_and(|status| status.logged_in),
        auth_method: auth.and_then(|status| status.auth_method),
    }
}

#[tauri::command]
pub fn claude_probe() -> AgentProbe {
    probe()
}

fn retire(child: RunningChild) {
    child.bridge.revoke_token(&child.token);
}

fn take_child(state: &ClaudeState, id: &str) -> Option<RunningChild> {
    let mut current = state.0.lock().expect("Claude child lock");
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

fn stop_matching(app: &AppHandle, state: &ClaudeState, id: &str, reason: &str) {
    let Some(mut child) = take_child(state, id) else {
        return;
    };
    let _ = child.process.kill();
    let code = child.process.wait().ok().and_then(|status| status.code());
    let id = child.id.clone();
    retire(child);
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
        let state = app.state::<ClaudeState>();
        let Some(mut child) = take_child(&state, &id) else {
            return;
        };
        let code = child.process.wait().ok().and_then(|status| status.code());
        retire(child);
        emit_exit(&app, &id, code, "exit");
    });
}

fn watch_idle(app: AppHandle, id: String) {
    thread::spawn(move || loop {
        thread::sleep(Duration::from_secs(60));
        let state = app.state::<ClaudeState>();
        let expired = state
            .0
            .lock()
            .expect("Claude child lock")
            .as_ref()
            .is_some_and(|child| child.id == id && child.last_used.elapsed() >= IDLE_TIMEOUT);
        if expired {
            stop_matching(&app, &state, &id, "idle");
            return;
        }
        let alive = state
            .0
            .lock()
            .expect("Claude child lock")
            .as_ref()
            .is_some_and(|child| child.id == id);
        if !alive {
            return;
        }
    });
}

#[tauri::command]
pub async fn claude_start(
    app: AppHandle,
    mcp: tauri::State<'_, McpServerState>,
    state: tauri::State<'_, ClaudeState>,
    model: String,
    voice: String,
) -> Result<ClaudeSession, String> {
    let probe = probe();
    if !probe.installed {
        return Err("Install Claude Code, then choose My plan again.".into());
    }
    if !probe.version.as_deref().is_some_and(version_is_supported) {
        return Err("Update Claude Code to 2.1.221 or newer, then choose My plan again.".into());
    }
    if !probe.logged_in {
        return Err("Open Claude Code and sign in, then choose My plan again.".into());
    }
    let (port, bridge) = {
        let server = mcp.0.lock().await;
        let Some(server) = server.as_ref() else {
            return Err("Turn on Local tool server in Settings, then try again.".into());
        };
        (server.port(), server.bridge())
    };
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("claude");
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    let voice_file = PrivateFile::create(directory.join("voice.txt"), &voice)
        .map_err(|error| error.to_string())?;
    let config_file = PrivateFile::create(directory.join("mcp.json"), &mcp_json(port, &token))
        .map_err(|error| error.to_string())?;
    let id = Uuid::new_v4().to_string();

    let binary = resolve_claude().ok_or("Install Claude Code, then choose My plan again.")?;
    let spawned = command(&binary)
        .args(claude_args(&model, voice_file.path(), config_file.path()))
        .current_dir(&directory)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn();
    let mut process = match spawned {
        Ok(process) => process,
        Err(error) => {
            bridge.revoke_token(&token);
            return Err(error.to_string());
        }
    };
    let stdin = process
        .stdin
        .take()
        .ok_or("Claude Code stdin is unavailable")?;
    let stdout = process
        .stdout
        .take()
        .ok_or("Claude Code stdout is unavailable")?;
    let stderr = process
        .stderr
        .take()
        .ok_or("Claude Code stderr is unavailable")?;
    bridge.register_token(
        token.clone(),
        Caller {
            kind: "child".into(),
            id: id.clone(),
        },
    );
    let child = RunningChild {
        id: id.clone(),
        token,
        process,
        stdin,
        bridge,
        _config: config_file,
        _voice: voice_file,
        last_used: Instant::now(),
    };
    let previous = state.0.lock().expect("Claude child lock").replace(child);
    if let Some(mut previous) = previous {
        let _ = previous.process.kill();
        let _ = previous.process.wait();
        retire(previous);
    }
    watch_stdout(app.clone(), id.clone(), stdout);
    thread::spawn(move || for _ in BufReader::new(stderr).lines() {});
    watch_idle(app, id.clone());
    Ok(ClaudeSession {
        caller: Caller {
            kind: "child".into(),
            id,
        },
    })
}

#[tauri::command]
pub fn claude_send(
    state: tauri::State<'_, ClaudeState>,
    id: String,
    line: String,
) -> Result<(), String> {
    let mut current = state.0.lock().expect("Claude child lock");
    let child = current
        .as_mut()
        .filter(|child| child.id == id)
        .ok_or("Claude Code is not running; choose My plan to start it again.")?;
    child.last_used = Instant::now();
    writeln!(child.stdin, "{line}").map_err(|error| error.to_string())?;
    child.stdin.flush().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn claude_stop(app: AppHandle, state: tauri::State<'_, ClaudeState>, id: String) {
    stop_matching(&app, &state, &id, "stop");
}

pub fn kill_on_exit(app: &AppHandle) {
    let child = app
        .state::<ClaudeState>()
        .0
        .lock()
        .expect("Claude child lock")
        .take();
    if let Some(mut child) = child {
        let _ = child.process.kill();
        let _ = child.process.wait();
        retire(child);
    }
}
