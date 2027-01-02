//! Task 314: each install kind on each system says where it is and the command that updates
//! it and signs it in, as the owner runs it; the search looks again each time and counts one
//! file once; what the webview gets names the home as "~".

use super::*;
use crate::{agent_probe, AgentProbe, PlanProbe, PlanRoute};
use std::cell::RefCell;

const WINDOWS_HOME: &str = "C:\\Users\\owner";
const MAC_HOME: &str = "/Users/owner";
const LINUX_HOME: &str = "/u/owner";

struct Row {
    name: &'static str,
    platform: Platform,
    path: String,
    target: Option<String>,
    tool: Option<PackageTool>,
    kind: InstallKind,
    place: &'static str,
    update: &'static str,
    sign_in: &'static str,
}

fn row(
    name: &'static str,
    platform: Platform,
    path: &str,
    target: Option<&str>,
    kind: InstallKind,
    place: &'static str,
    update: &'static str,
    sign_in: &'static str,
) -> Row {
    Row {
        name,
        platform,
        path: path.to_string(),
        target: target.map(str::to_string),
        tool: None,
        kind,
        place,
        update,
        sign_in,
    }
}

fn home_of(platform: Platform) -> &'static str {
    match platform {
        Platform::Windows => WINDOWS_HOME,
        Platform::Mac => MAC_HOME,
        Platform::Linux => LINUX_HOME,
    }
}

/// Every install kind the setup documentation names, on the systems it runs on, and the
/// places outside them.
fn rows() -> Vec<Row> {
    use InstallKind::*;
    use Platform::*;
    let npm = "npm install -g @anthropic-ai/claude-code@latest";
    // PowerShell runs `npm` as npm.ps1, which the default script policy stops; the .cmd
    // launcher runs under any policy
    let npm_windows = "npm.cmd install -g @anthropic-ai/claude-code@latest";
    let mut rows = vec![
        // Windows: the owner's case, the native installer's folder outside MEW's PATH
        row(
            "Windows, native, in the home folder",
            Windows,
            &format!("{WINDOWS_HOME}\\.local\\bin\\claude.exe"),
            None,
            Native,
            "~\\.local\\bin\\claude.exe",
            "& \"$env:USERPROFILE\\.local\\bin\\claude.exe\" update",
            "& \"$env:USERPROFILE\\.local\\bin\\claude.exe\" auth login",
        ),
        row(
            "Windows, npm's .cmd",
            Windows,
            &format!("{WINDOWS_HOME}\\AppData\\Roaming\\npm\\claude.cmd"),
            None,
            Npm,
            "~\\AppData\\Roaming\\npm\\claude.cmd",
            npm_windows,
            "& \"$env:USERPROFILE\\AppData\\Roaming\\npm\\claude.cmd\" auth login",
        ),
        row(
            "Windows, WinGet for the owner",
            Windows,
            &format!("{WINDOWS_HOME}\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe"),
            Some(&format!(
                "\\\\?\\{WINDOWS_HOME}\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe\\claude.exe"
            )),
            Winget,
            "~\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe",
            "winget upgrade Anthropic.ClaudeCode",
            "& \"$env:USERPROFILE\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe\" auth login",
        ),
        row(
            "Windows, WinGet for the machine",
            Windows,
            "C:\\Program Files\\WinGet\\Links\\claude.exe",
            None,
            Winget,
            "C:\\Program Files\\WinGet\\Links\\claude.exe",
            "winget upgrade Anthropic.ClaudeCode",
            "& \"C:\\Program Files\\WinGet\\Links\\claude.exe\" auth login",
        ),
        row(
            "Windows, a folder outside the home",
            Windows,
            "D:\\tools\\claude.exe",
            None,
            Other,
            "claude.exe in a folder outside your home folder",
            "claude update",
            "claude auth login",
        ),
        row(
            "Windows, a home folder with a $ in its name",
            Windows,
            &format!("{WINDOWS_HOME}\\my$tools\\claude.exe"),
            None,
            Other,
            "~\\my$tools\\claude.exe",
            "& (Join-Path $env:USERPROFILE 'my$tools\\claude.exe') update",
            "& (Join-Path $env:USERPROFILE 'my$tools\\claude.exe') auth login",
        ),
        row(
            "Windows, a home folder with a quote in its name",
            Windows,
            &format!("{WINDOWS_HOME}\\o'neil \"tools\"\\claude.exe"),
            None,
            Other,
            "~\\o'neil \"tools\"\\claude.exe",
            "& (Join-Path $env:USERPROFILE 'o''neil \"tools\"\\claude.exe') update",
            "& (Join-Path $env:USERPROFILE 'o''neil \"tools\"\\claude.exe') auth login",
        ),
        row(
            "Windows, a home folder with a $ and a curly quote in its name",
            Windows,
            &format!("{WINDOWS_HOME}\\o\u{2019}neil $tools\\claude.exe"),
            None,
            Other,
            "~\\o\u{2019}neil $tools\\claude.exe",
            "& (Join-Path $env:USERPROFILE 'o\u{2019}\u{2019}neil $tools\\claude.exe') update",
            "& (Join-Path $env:USERPROFILE 'o\u{2019}\u{2019}neil $tools\\claude.exe') auth login",
        ),
        row(
            "Windows, a system folder with a $ and a curly quote in its name",
            Windows,
            "C:\\Program Files\\o\u{2018}brien$\\claude.exe",
            None,
            Other,
            "C:\\Program Files\\o\u{2018}brien$\\claude.exe",
            "& 'C:\\Program Files\\o\u{2018}\u{2018}brien$\\claude.exe' update",
            "& 'C:\\Program Files\\o\u{2018}\u{2018}brien$\\claude.exe' auth login",
        ),
        // a Mac: the native installer, both Homebrew casks, npm
        row(
            "Mac, native",
            Mac,
            "/Users/owner/.local/bin/claude",
            Some("/Users/owner/.local/share/claude/versions/2.1.336"),
            Native,
            "~/.local/bin/claude",
            "~/.local/bin/claude update",
            "~/.local/bin/claude auth login",
        ),
        row(
            "Mac, Homebrew's claude-code",
            Mac,
            "/opt/homebrew/bin/claude",
            Some("/opt/homebrew/Caskroom/claude-code/2.1.336/claude"),
            Homebrew,
            "/opt/homebrew/bin/claude",
            "brew upgrade claude-code",
            "/opt/homebrew/bin/claude auth login",
        ),
        row(
            "Mac, Homebrew's claude-code@latest",
            Mac,
            "/opt/homebrew/bin/claude",
            Some("/opt/homebrew/Caskroom/claude-code@latest/2.1.340/claude"),
            HomebrewLatest,
            "/opt/homebrew/bin/claude",
            "brew upgrade claude-code@latest",
            "/opt/homebrew/bin/claude auth login",
        ),
        row(
            "Mac, npm",
            Mac,
            "/usr/local/bin/claude",
            Some("/usr/local/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe"),
            Npm,
            "/usr/local/bin/claude",
            npm,
            "/usr/local/bin/claude auth login",
        ),
        row(
            "Mac, a home folder with a space in its name",
            Mac,
            "/Users/owner/Dev Tools/claude",
            None,
            Other,
            "~/Dev Tools/claude",
            "~/'Dev Tools/claude' update",
            "~/'Dev Tools/claude' auth login",
        ),
        // Linux: the native installer, the three package repositories, npm under nvm
        row(
            "Linux, native",
            Linux,
            "/u/owner/.local/bin/claude",
            None,
            Native,
            "~/.local/bin/claude",
            "~/.local/bin/claude update",
            "~/.local/bin/claude auth login",
        ),
        row(
            "Linux, /usr/bin with no package tool MEW knows",
            Linux,
            "/usr/bin/claude",
            None,
            Other,
            "/usr/bin/claude",
            "/usr/bin/claude update",
            "/usr/bin/claude auth login",
        ),
        row(
            "Linux, npm under nvm",
            Linux,
            "/u/owner/.nvm/versions/node/v22.12.0/bin/claude",
            Some("/u/owner/.nvm/versions/node/v22.12.0/lib/node_modules/@anthropic-ai/claude-code/cli.js"),
            Npm,
            "~/.nvm/versions/node/v22.12.0/bin/claude",
            npm,
            "~/.nvm/versions/node/v22.12.0/bin/claude auth login",
        ),
        row(
            "Linux, a home folder with a quote in its name",
            Linux,
            "/u/owner/it's here/claude",
            None,
            Other,
            "~/it's here/claude",
            "~/'it'\\''s here/claude' update",
            "~/'it'\\''s here/claude' auth login",
        ),
        // a system tree with a folder of the user's own: said by its file alone
        row(
            "Linux, a per-user Nix profile",
            Linux,
            "/nix/var/nix/profiles/per-user/owner/profile/bin/claude",
            None,
            Other,
            "claude in a folder outside your home folder",
            "claude update",
            "claude auth login",
        ),
        row(
            "Windows, ProgramData with the user's folder",
            Windows,
            "C:\\ProgramData\\owner\\tools\\claude.exe",
            None,
            Other,
            "claude.exe in a folder outside your home folder",
            "claude update",
            "claude auth login",
        ),
    ];
    for (tool, kind, update) in [
        (
            PackageTool::Apt,
            InstallKind::Apt,
            "sudo apt update && sudo apt upgrade claude-code",
        ),
        (PackageTool::Dnf, InstallKind::Dnf, "sudo dnf upgrade claude-code"),
        (
            PackageTool::Apk,
            InstallKind::Apk,
            "apk update && apk upgrade claude-code",
        ),
    ] {
        rows.push(Row {
            tool: Some(tool),
            ..row(
                "Linux, a package repository",
                Linux,
                "/usr/bin/claude",
                None,
                kind,
                "/usr/bin/claude",
                update,
                "/usr/bin/claude auth login",
            )
        });
    }
    rows
}

#[test]
fn each_install_kind_says_where_it_is_and_the_command_that_updates_it() {
    for row in rows() {
        let home = home_of(row.platform);
        let install = claude_install(&row.path, row.target.as_deref(), home, row.platform, row.tool);
        assert_eq!(install.kind, row.kind, "{}: the kind", row.name);
        assert_eq!(install.place, row.place, "{}: the place", row.name);
        assert_eq!(install.update, row.update, "{}: the update", row.name);
        assert_eq!(install.sign_in, row.sign_in, "{}: the sign-in", row.name);
        assert_eq!(
            format!("{} auth login", install.run),
            row.sign_in,
            "{}: the install as a command's first word",
            row.name
        );
        assert_eq!(
            install.powershell,
            row.platform == Platform::Windows,
            "{}: run in PowerShell on Windows, a terminal elsewhere",
            row.name
        );
    }
}

#[test]
fn no_place_or_command_names_the_user() {
    for row in rows() {
        let home = home_of(row.platform);
        let install = claude_install(&row.path, row.target.as_deref(), home, row.platform, row.tool);
        for said in [&install.place, &install.run, &install.update, &install.sign_in] {
            assert!(!said.contains("owner"), "{}: {said}", row.name);
        }
    }
}

/* A place or command is said as it is only when none of its parts is the user's name (the
   home folder's last part, without case on Windows): a system tree can hold a folder of the
   user's own, and a home folder can hold one named like the user. Otherwise the file is
   said alone and the command is the bare `claude`, so no name reaches the card, the
   command or the stored chat line. */
#[test]
fn a_place_with_the_users_name_in_it_is_said_by_its_file_alone() {
    let cases = [
        (
            Platform::Linux,
            LINUX_HOME,
            "/nix/var/nix/profiles/per-user/owner/profile/bin/claude",
            "claude",
        ),
        (
            Platform::Windows,
            WINDOWS_HOME,
            "C:\\ProgramData\\owner\\tools\\claude.exe",
            "claude.exe",
        ),
        (
            Platform::Windows,
            WINDOWS_HOME,
            "C:\\Program Files\\OWNER\\claude.exe",
            "claude.exe",
        ),
        (Platform::Mac, MAC_HOME, "/opt/owner/bin/claude", "claude"),
        (Platform::Mac, MAC_HOME, "/Users/owner/owner/bin/claude", "claude"),
    ];
    for (platform, home, path, file) in cases {
        let install = claude_install(path, None, home, platform, None);
        assert_eq!(
            install.place,
            format!("{file} in a folder outside your home folder"),
            "{path}: the place"
        );
        assert_eq!(install.run, "claude", "{path}: the command's first word");
        assert_eq!(install.update, "claude update", "{path}: the update");
        assert_eq!(install.sign_in, "claude auth login", "{path}: the sign-in");
        let folder = &path[..path.len() - file.len() - 1];
        assert_eq!(folder_place(folder, home, platform), None, "{folder}: a folder looked in");
    }
    /* the install's own file name says nothing of the user, even one named "claude" */
    let install = claude_install("/Users/claude/.local/bin/claude", None, "/Users/claude", Platform::Mac, None);
    assert_eq!(install.place, "~/.local/bin/claude");
    assert_eq!(install.update, "~/.local/bin/claude update");
    assert_eq!(folder_place("/Users/claude/claude", "/Users/claude", Platform::Mac), None);
    /* a system folder that names nobody is still said as it is */
    let install = claude_install("/nix/var/nix/profiles/default/bin/claude", None, LINUX_HOME, Platform::Linux, None);
    assert_eq!(install.place, "/nix/var/nix/profiles/default/bin/claude");
    assert_eq!(install.run, "/nix/var/nix/profiles/default/bin/claude");
}

#[test]
fn the_native_update_is_claude_update_and_a_package_install_is_its_managers_own() {
    let native: Vec<Row> = rows()
        .into_iter()
        .filter(|row| row.kind == InstallKind::Native)
        .collect();
    assert_eq!(native.len(), 3, "one per system");
    for row in native {
        assert!(row.update.ends_with(" update"), "{}", row.name);
    }
    for row in rows().into_iter().filter(|row| {
        !matches!(row.kind, InstallKind::Native | InstallKind::Other)
    }) {
        assert!(!row.update.contains("claude update"), "{}", row.name);
        assert!(!row.update.contains("auth"), "{}", row.name);
    }
}

#[test]
fn npm_on_windows_updates_through_its_cmd_launcher() {
    let npm: Vec<Row> = rows()
        .into_iter()
        .filter(|row| row.kind == InstallKind::Npm)
        .collect();
    assert!(npm.iter().any(|row| row.platform == Platform::Windows));
    assert!(npm.iter().any(|row| row.platform != Platform::Windows));
    for row in npm {
        let home = home_of(row.platform);
        let install = claude_install(&row.path, row.target.as_deref(), home, row.platform, row.tool);
        let launcher = if row.platform == Platform::Windows { "npm.cmd" } else { "npm" };
        assert_eq!(
            install.update,
            format!("{launcher} install -g @anthropic-ai/claude-code@latest"),
            "{}",
            row.name
        );
    }
}

#[test]
fn powershell_single_quotes_double_every_quote_mark_powershell_reads() {
    // PowerShell takes the curly single quotes as quote marks too
    assert_eq!(
        powershell_quote("a'b\u{2018}c\u{2019}d\u{201A}e\u{201B}f"),
        "'a''b\u{2018}\u{2018}c\u{2019}\u{2019}d\u{201A}\u{201A}e\u{201B}\u{201B}f'"
    );
    assert_eq!(powershell_quote("plain"), "'plain'");
}

#[test]
fn the_known_folders_are_the_installers_own_after_the_path() {
    let env = |name: &str| match name {
        "APPDATA" => Some(PathBuf::from("R")),
        "LOCALAPPDATA" => Some(PathBuf::from("L")),
        "ProgramFiles" => Some(PathBuf::from("P")),
        _ => None,
    };
    let home = Path::new("H");
    let local_bin = home.join(".local").join("bin");
    assert_eq!(
        known_folders(home, Platform::Windows, env),
        [
            local_bin.clone(),
            PathBuf::from("R").join("npm"),
            PathBuf::from("L").join("Microsoft").join("WinGet").join("Links"),
            PathBuf::from("P").join("WinGet").join("Links"),
        ]
    );
    assert_eq!(
        known_folders(home, Platform::Mac, env),
        [
            local_bin.clone(),
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/usr/local/bin"),
        ]
    );
    assert_eq!(
        known_folders(home, Platform::Linux, env),
        [
            local_bin,
            PathBuf::from("/usr/local/bin"),
            PathBuf::from("/usr/bin"),
        ]
    );
}

#[test]
fn the_search_asks_only_whether_each_named_file_is_there() {
    let asked = RefCell::new(Vec::new());
    let path = [PathBuf::from("P1"), PathBuf::from("P2")];
    let known = [PathBuf::from("K1"), PathBuf::from("K2")];
    let names = Platform::Windows.claude_names();
    let found = find_installs(
        &path,
        &known,
        names,
        |file| {
            asked.borrow_mut().push(file.to_path_buf());
            file == Path::new("K2").join("claude.cmd")
        },
        |a, b| a == b,
    );
    assert_eq!(found, [Path::new("K2").join("claude.cmd")]);
    let asked = asked.into_inner();
    let folders = ["P1", "P2", "K1", "K2"];
    let mut expected = Vec::new();
    for folder in folders {
        let stop = folder == "K2";
        for name in names {
            expected.push(Path::new(folder).join(name));
            if stop && *name == "claude.cmd" {
                break;
            }
        }
    }
    assert_eq!(asked, expected, "each folder's names, in order, and nothing else");
}

/// A home folder of its own under the system's temporary folder, with MEW's PATH as one
/// folder of its own, empty until a row puts a file there.
struct Home {
    root: PathBuf,
    home: PathBuf,
    on_path: PathBuf,
}

impl Home {
    fn new(name: &str) -> Self {
        let root = std::env::temp_dir().join(format!("mew-install-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let home = root.join("home");
        let on_path = root.join("on path");
        std::fs::create_dir_all(home.join(".local").join("bin")).unwrap();
        std::fs::create_dir_all(&on_path).unwrap();
        Self {
            root,
            home,
            on_path,
        }
    }

    fn local_bin(&self) -> PathBuf {
        self.home.join(".local").join("bin")
    }

    fn put(folder: &Path) -> PathBuf {
        let file = folder.join(Platform::current().claude_names()[0]);
        std::fs::write(&file, "").unwrap();
        file
    }

    fn search(&self, path_folders: &[PathBuf]) -> (Option<PathBuf>, InstallSearch) {
        search_claude(
            path_folders,
            &[self.local_bin()],
            Some(&self.home),
            Platform::current(),
            None,
        )
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

fn local_bin_place() -> String {
    let sep = Platform::current().separator();
    format!("~{sep}.local{sep}bin")
}

#[test]
fn an_install_made_after_one_search_is_found_by_the_next() {
    let at = Home::new("later");
    let (path, search) = at.search(&[at.on_path.clone()]);
    assert_eq!(path, None);
    assert_eq!(search.install, None);
    assert_eq!(search.looked, [local_bin_place()]);
    assert_eq!(search.system, Platform::current());

    let file = Home::put(&at.local_bin());
    let (path, search) = at.search(&[at.on_path.clone()]);
    assert_eq!(path, Some(file));
    let install = search.install.expect("found on the next search");
    assert_eq!(install.kind, InstallKind::Native);
    let sep = Platform::current().separator();
    assert_eq!(
        install.place,
        format!("{}{sep}{}", local_bin_place(), Platform::current().claude_names()[0])
    );
    assert!(search.others.is_empty());
}

#[test]
fn with_two_installs_mew_runs_the_one_on_its_path_and_names_the_other() {
    let at = Home::new("two");
    let tools = at.home.join("tools");
    std::fs::create_dir_all(&tools).unwrap();
    let on_path = Home::put(&tools);
    Home::put(&at.local_bin());
    let (path, search) = at.search(&[at.on_path.clone(), tools]);
    assert_eq!(path, Some(on_path));
    let sep = Platform::current().separator();
    let name = Platform::current().claude_names()[0];
    let install = search.install.expect("the one MEW runs");
    assert_eq!(install.place, format!("~{sep}tools{sep}{name}"));
    assert_eq!(
        search.others,
        [OtherInstall {
            kind: InstallKind::Native,
            place: format!("{}{sep}{name}", local_bin_place()),
        }]
    );
}

#[test]
fn a_path_folder_that_is_a_known_folder_counts_its_install_once() {
    let at = Home::new("once");
    let file = Home::put(&at.local_bin());
    let (path, search) = at.search(&[at.local_bin()]);
    assert_eq!(path, Some(file));
    assert_eq!(search.install.map(|install| install.kind), Some(InstallKind::Native));
    assert!(search.others.is_empty());
}

fn strings(value: &serde_json::Value, out: &mut Vec<String>) {
    match value {
        serde_json::Value::String(text) => out.push(text.clone()),
        serde_json::Value::Array(items) => items.iter().for_each(|item| strings(item, out)),
        serde_json::Value::Object(fields) => fields.iter().for_each(|(key, item)| {
            out.push(key.clone());
            strings(item, out);
        }),
        _ => {}
    }
}

#[test]
fn the_webview_gets_places_and_commands_and_the_path_stays_in_the_shell() {
    let at = Home::new("sent");
    let file = Home::put(&at.local_bin());
    let (path, search) = at.search(&[at.on_path.clone()]);
    assert_eq!(path.as_deref(), Some(file.as_path()));
    let probe = AgentProbe {
        search,
        ..agent_probe(
            &file,
            Some("2.1.220 (Claude Code)".into()),
            PlanProbe {
                route: PlanRoute::AsIs,
                status: None,
                environment_key: false,
                environment_gateway: false,
                aside_method: None,
            },
        )
    };
    assert_eq!(probe.path.as_deref(), Some(file.to_string_lossy().as_ref()));
    let sent = serde_json::to_value(&probe).unwrap();
    assert!(sent.get("path").is_none(), "the file's full path is kept in the shell");
    assert_eq!(sent["install"]["kind"], "native");
    assert!(sent["install"]["signIn"].is_string());
    assert!(sent["install"]["run"].is_string());
    assert!(sent["others"].is_array());
    assert!(sent["looked"].is_array());
    assert!(sent["system"].is_string());
    let mut all = Vec::new();
    strings(&sent, &mut all);
    let home = at.home.to_string_lossy().into_owned();
    for text in all {
        assert!(!text.contains(&home), "sent with the home's path: {text}");
    }
}
