use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    str::FromStr,
};

pub const MIN_CLAUDE_VERSION: (u64, u64, u64) = (2, 1, 221);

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

pub fn claude_args(model: &str, voice: &Path, mcp_config: &Path) -> Vec<String> {
    [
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
    .into()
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
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .truncate(true)
        .write(true)
        .mode(0o600)
        .open(path)?;
    use std::io::Write;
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

#[cfg(test)]
mod tests;
