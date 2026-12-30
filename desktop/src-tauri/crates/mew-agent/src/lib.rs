use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    process::{Child, Command},
    str::FromStr,
};

mod shutdown;

pub use shutdown::{exit_in_order, KillOnClose};

pub const MIN_CLAUDE_VERSION: (u64, u64, u64) = (2, 1, 221);

/// The fix line when the saved plan model is outside the card's list (PLAN_MODELS).
/// It never asks for a resend: MEW's rules floor may already have acted on the
/// message, and sending it again would act on it twice (task 95). The app's
/// CLAUDE_MODEL_FIX is the same text (model-select.test.ts reads this file).
pub const MODEL_FIX: &str =
    "Choose a model under Use your Claude plan in Settings, and your next message uses it.";

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AgentKind {
    ClaudeCode,
}

impl FromStr for AgentKind {
    type Err = String;
    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "claude-code" => Ok(Self::ClaudeCode),
            _ => Err("MEW does not recognize that installed agent".into()),
        }
    }
}

impl AgentKind {
    pub fn binary(self) -> &'static str {
        match self {
            Self::ClaudeCode => "claude",
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct AuthStatus {
    #[serde(rename = "loggedIn")]
    pub logged_in: bool,
    #[serde(rename = "authMethod")]
    pub auth_method: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProbe {
    pub installed: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    /// The version meets MIN_CLAUDE_VERSION. Rust owns the floor; the webview reads this.
    pub supported: bool,
    pub logged_in: bool,
    pub auth_method: Option<String>,
}

pub fn parse_version(value: &str) -> Option<(u64, u64, u64)> {
    let mut parts = value.trim().split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    let patch = parts
        .next()?
        .split(|character: char| !character.is_ascii_digit())
        .next()?
        .parse()
        .ok()?;
    Some((major, minor, patch))
}

pub fn version_is_supported(version: &str) -> bool {
    parse_version(version).is_some_and(|version| version >= MIN_CLAUDE_VERSION)
}

/// The models the Settings card offers, as Claude Code takes them. The card's list in
/// app/src/adapters/model/claudeProbe.ts is the same list (a drift test reads this one).
pub const PLAN_MODELS: &[&str] = &["sonnet", "opus", "fable"];

/// The saved plan model, when it is one the card offers. The value comes from settings a
/// backup can restore, so only these exact names become an argument; anything else (a
/// flag such as "--bare", a model id, cmd.exe syntax) gets the line that sends the owner
/// to the card. Every name on the list starts with a letter, so the value after --model
/// is never read as a flag.
pub fn check_model(model: &str) -> Result<&'static str, String> {
    PLAN_MODELS
        .iter()
        .find(|offered| **offered == model)
        .copied()
        .ok_or_else(|| MODEL_FIX.into())
}

/// The arguments for one Claude Code child. `web_search` is the owner's Web research switch:
/// on, the child's only built-in tool is WebSearch; off, it has none, and MEW's own tools
/// (mcp__mew) are all it can use either way.
pub fn claude_args(
    model: &str,
    voice: &Path,
    mcp_config: &Path,
    web_search: bool,
) -> Result<Vec<String>, String> {
    let model = check_model(model)?;
    let mut args: Vec<String> = [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--model",
        model,
        "--system-prompt-file",
    ]
    .map(String::from)
    .into();
    args.push(voice.to_string_lossy().into_owned());
    args.push("--mcp-config".into());
    args.push(mcp_config.to_string_lossy().into_owned());
    args.push("--strict-mcp-config".into());
    // `--tools ""` is Claude Code's documented "no built-in tools".
    let tools: &[&str] = if web_search {
        &["--tools", "WebSearch", "--allowedTools", "mcp__mew", "WebSearch"]
    } else {
        &["--tools", "", "--allowedTools", "mcp__mew"]
    };
    args.extend(tools.iter().map(|arg| arg.to_string()));
    args.extend(
        [
            "--permission-mode",
            "dontAsk",
            "--disable-slash-commands",
            "--no-session-persistence",
        ]
        .map(String::from),
    );
    Ok(args)
}

pub fn mcp_json(port: u16, token: &str) -> String {
    serde_json::json!({
        "mcpServers": {
            "mew": {
                "type": "http",
                "url": format!("http://127.0.0.1:{port}/mcp"),
                "headers": { "Authorization": format!("Bearer {token}") },
                "alwaysLoad": true,
            }
        }
    })
    .to_string()
}

/// One user turn on Claude Code's stream-json input, built here from the owner's text
/// (SEC 4): the webview hands over text, never a line, so whatever the text says it
/// reaches Claude Code as the content of a user message. JSON escaping keeps it on one
/// line: a newline or a whole control_request inside the text is text.
pub fn user_turn_line(text: &str) -> String {
    serde_json::json!({
        "type": "user",
        "message": { "role": "user", "content": text },
        "parent_tool_use_id": null,
    })
    .to_string()
}

#[cfg(unix)]
pub fn write_private(path: &Path, contents: &str) -> std::io::Result<()> {
    use std::{
        io::Write,
        os::unix::fs::{OpenOptionsExt, PermissionsExt},
    };
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .truncate(true)
        .write(true)
        .mode(0o600)
        .open(path)?;
    // mode() applies only when the file is created; a file left behind keeps its old mode.
    file.set_permissions(std::fs::Permissions::from_mode(0o600))?;
    file.write_all(contents.as_bytes())
}

#[cfg(not(unix))]
pub fn write_private(path: &Path, contents: &str) -> std::io::Result<()> {
    std::fs::write(path, contents)
}

pub struct PrivateFile {
    path: PathBuf,
}

impl PrivateFile {
    pub fn create(path: PathBuf, contents: &str) -> std::io::Result<Self> {
        write_private(&path, contents)?;
        Ok(Self { path })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for PrivateFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// The command that starts an installed agent at `path`, with no console window on Windows.
///
/// A `.cmd` or `.bat` (an npm install of Claude Code) goes through `Command::new` like an
/// `.exe`: since Rust 1.77.2 std runs batch files through cmd.exe with its own quoting and
/// refuses an argument it cannot pass safely. Do not wrap it in an explicit `cmd.exe /C`,
/// which re-parses the line by cmd's own rules and drops that protection.
pub fn agent_command(path: &Path) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// The two credentials Claude Code ranks above the owner's plan sign-in, in its documented
/// authentication order: `ANTHROPIC_AUTH_TOKEN`, then `ANTHROPIC_API_KEY`, which `-p` uses
/// whenever it is present. The plan child runs without them, so a turn on the plan counts
/// toward the plan, as Settings says (task 195). MEW reads neither value: it only names them.
pub const PLAN_ROUTE_UNSET: [&str; 2] = ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"];

/// `agent_command` for the plan child: the same command, with every variable MEW has except
/// the two in `PLAN_ROUTE_UNSET`. Claude Code itself runs as installed (task 195).
pub fn plan_command(path: &Path) -> Command {
    let mut command = agent_command(path);
    for name in PLAN_ROUTE_UNSET {
        command.env_remove(name);
    }
    command
}

/// The status probe's arguments: `claude auth status --json`. MEW reads two fields of its
/// answer, `loggedIn` and `authMethod` (`AuthStatus`), and never a credential.
pub const AUTH_STATUS_ARGS: [&str; 3] = ["auth", "status", "--json"];

/// The status probe Settings reads for the plan route (task 208).
pub fn status_command(path: &Path) -> Command {
    let mut command = agent_command(path);
    command.args(AUTH_STATUS_ARGS);
    command
}

/// Ends `child` and everything it started, then reaps it and returns its exit code.
///
/// On Windows a batch install runs cmd.exe, which starts node: killing cmd.exe alone leaves
/// node running, so the whole tree is ended by `taskkill /T /F` while MEW still holds the
/// child's handle (the PID cannot be reused while that handle is open).
pub fn end_process_tree(child: &mut Child) -> Option<i32> {
    #[cfg(windows)]
    {
        use std::{os::windows::process::CommandExt, process::Stdio};
        if matches!(child.try_wait(), Ok(None)) {
            let system = std::env::var_os("SystemRoot")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
            let _ = Command::new(system.join("System32").join("taskkill.exe"))
                .args(["/T", "/F", "/PID", &child.id().to_string()])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .status();
        }
    }
    let _ = child.kill();
    child.wait().ok().and_then(|status| status.code())
}

/// True for the per-child files MEW writes into its agent directory (and the fixed names
/// earlier builds used), so files a crash left behind can be removed before the next start.
pub fn is_child_file(name: &str) -> bool {
    let per_child = |prefix: &str, suffix: &str| {
        name.strip_prefix(prefix)
            .and_then(|rest| rest.strip_suffix(suffix))
            .is_some_and(|id| {
                !id.is_empty() && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
            })
    };
    matches!(name, "mcp.json" | "voice.txt")
        || per_child("mcp-", ".json")
        || per_child("voice-", ".txt")
}

#[cfg(test)]
mod tests;
