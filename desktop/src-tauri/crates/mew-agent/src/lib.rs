use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    process::{Child, Command},
    str::FromStr,
};

pub const MIN_CLAUDE_VERSION: (u64, u64, u64) = (2, 1, 221);

/// The fix line when the saved plan model is not a model name Claude Code takes.
pub const MODEL_FIX: &str =
    "Choose a model under Use your Claude plan in Settings, then send your message again.";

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

/// A model alias or id as Claude Code takes it ("sonnet", "opus", "sonnet[1m]",
/// "claude-sonnet-4-5"): letters, digits, '.', '_', '[', ']' and '-', 1 to 64 characters.
/// The value comes from settings a backup can restore, so it is checked before it
/// becomes an argument; on Windows that argument passes through cmd.exe.
pub fn check_model(model: &str) -> Result<&str, String> {
    let allowed = |character: char| {
        character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '[' | ']' | '-')
    };
    if (1..=64).contains(&model.len()) && model.chars().all(allowed) {
        Ok(model)
    } else {
        Err(MODEL_FIX.into())
    }
}

pub fn claude_args(model: &str, voice: &Path, mcp_config: &Path) -> Result<Vec<String>, String> {
    let model = check_model(model)?;
    Ok([
        "-p".into(),
        "--input-format".into(),
        "stream-json".into(),
        "--output-format".into(),
        "stream-json".into(),
        "--verbose".into(),
        "--include-partial-messages".into(),
        "--model".into(),
        model.into(),
        "--system-prompt-file".into(),
        voice.to_string_lossy().into_owned(),
        "--mcp-config".into(),
        mcp_config.to_string_lossy().into_owned(),
        "--strict-mcp-config".into(),
        "--tools".into(),
        "WebSearch".into(),
        "--allowedTools".into(),
        "mcp__mew".into(),
        "WebSearch".into(),
        "--permission-mode".into(),
        "dontAsk".into(),
        "--disable-slash-commands".into(),
        "--no-session-persistence".into(),
    ]
    .into())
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
