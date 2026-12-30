use super::*;

#[test]
fn the_agent_registry_accepts_only_known_adapters() {
    assert_eq!(
        AgentKind::from_str("claude-code").unwrap(),
        AgentKind::ClaudeCode
    );
    assert!(AgentKind::from_str("arbitrary-command").is_err());
    assert_eq!(AgentKind::ClaudeCode.binary(), "claude");
}

#[test]
fn claude_uses_the_measured_stream_and_guarded_mcp_flags() {
    let args = claude_args(
        "sonnet",
        Path::new("/app-data/claude/voice.txt"),
        Path::new("/app-data/claude/mcp.json"),
    );
    assert_eq!(
        args,
        [
            "-p",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--model",
            "sonnet",
            "--system-prompt-file",
            "/app-data/claude/voice.txt",
            "--mcp-config",
            "/app-data/claude/mcp.json",
            "--strict-mcp-config",
            "--tools",
            "WebSearch",
            "--allowedTools",
            "mcp__mew",
            "WebSearch",
            "--permission-mode",
            "dontAsk",
            "--disable-slash-commands",
            "--no-session-persistence",
        ]
    );
    assert!(!args.contains(&"--bare".into()));
}

#[test]
fn the_mcp_wait_needs_the_documented_version() {
    assert!(version_is_supported("2.1.221"));
    assert!(version_is_supported("2.1.336 (Claude Code)"));
    assert!(!version_is_supported("2.1.220"));
    assert!(!version_is_supported("unknown"));
}

#[test]
fn auth_probe_reads_only_the_status_fields() {
    let status: AuthStatus = serde_json::from_str(
        "{\"loggedIn\":true,\"authMethod\":\"subscription\",\"ignored\":\"not-read\"}",
    )
    .unwrap();
    assert!(status.logged_in);
    assert_eq!(status.auth_method.as_deref(), Some("subscription"));
}

#[cfg(unix)]
#[test]
fn mcp_config_is_private_and_removable() {
    use std::os::unix::fs::PermissionsExt;
    let path = std::env::temp_dir()
        .join(format!("mew-agent-test-{}", std::process::id()))
        .join("mcp.json");
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let config = PrivateFile::create(path.clone(), &mcp_json(43117, "test-child-token")).unwrap();
    assert_eq!(
        std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o600
    );
    let written = std::fs::read_to_string(&path).unwrap();
    assert!(written.contains("127.0.0.1:43117"));
    drop(config);
    assert!(!path.exists());
    std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
}
