//! Which Claude Code MEW runs on this system, and the commands that update it and sign it
//! in (task 314). A Windows install can sit outside MEW's PATH (the native installer's
//! `~\.local\bin`), a Mac app started from Finder has a PATH without Homebrew's folder, and
//! a PATH changed after MEW started is one MEW never sees. So each probe looks again: on
//! MEW's PATH first, then in the folders Claude Code's installers use. It asks whether a
//! file is there and, for each one found, where its link points (a path, as `ls -l` shows
//! it); the probe then asks the install MEW runs for its version and sign-in, as before.
//! Nothing under Claude Code's own settings folder is read.
//!
//! The commands follow Claude Code's setup documentation (code.claude.com/docs/en/setup):
//! `claude update` for the native installer, and the package manager's own upgrade for npm,
//! Homebrew, WinGet, apt, dnf and apk, whose installs `claude update` leaves as they are. MEW
//! shows a command and never runs it. The words and commands are built from strings, so the
//! rows give every platform's paths as data on any runner.

use serde::Serialize;
use std::path::{Path, PathBuf};

/// The system the paths belong to.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    Windows,
    Mac,
    Linux,
}

impl Platform {
    /// The system MEW runs on.
    pub const fn current() -> Self {
        if cfg!(windows) {
            Self::Windows
        } else if cfg!(target_os = "macos") {
            Self::Mac
        } else {
            Self::Linux
        }
    }

    fn separator(self) -> &'static str {
        match self {
            Self::Windows => "\\",
            Self::Mac | Self::Linux => "/",
        }
    }

    /// The names Claude Code's installers give its file, in the order MEW takes them.
    pub fn claude_names(self) -> &'static [&'static str] {
        match self {
            Self::Windows => &["claude.exe", "claude.cmd", "claude.bat", "claude"],
            Self::Mac | Self::Linux => &["claude"],
        }
    }
}

/// How Claude Code came onto this system, which decides the command that updates it.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum InstallKind {
    /// The native installer: `claude update`.
    Native,
    /// A global npm package.
    Npm,
    /// Homebrew's `claude-code` cask.
    Homebrew,
    /// Homebrew's `claude-code@latest` cask.
    HomebrewLatest,
    /// WinGet's `Anthropic.ClaudeCode`.
    Winget,
    /// The apt repository.
    Apt,
    /// The dnf repository.
    Dnf,
    /// The apk repository.
    Apk,
    /// A place none of those use: `claude update` is the command to try.
    Other,
}

/// The Linux package tool on this system, for an install in `/usr/bin`.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PackageTool {
    Apt,
    Dnf,
    Apk,
}

/// The install MEW runs, as the webview gets it. `place` is home-relative
/// ("~/.local/bin/claude", "~\.local\bin\claude.exe"), a system folder as it is, or the file's
/// name alone for a folder outside both, so no path that carries the system user's name
/// leaves the shell. `run` is the install as a command's first word, and `update` and
/// `sign_in` are the commands as the owner runs them: in PowerShell on Windows
/// (`powershell`), in a terminal elsewhere.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeInstall {
    pub kind: InstallKind,
    pub place: String,
    pub run: String,
    pub update: String,
    pub sign_in: String,
    pub powershell: bool,
}

/// A second install MEW found and does not run, named so the owner updates the right one.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OtherInstall {
    pub kind: InstallKind,
    pub place: String,
}

/// What one search tells the webview: the install MEW runs, the others it found, the known
/// folders it looked in (as places), and the system.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallSearch {
    pub install: Option<ClaudeInstall>,
    pub others: Vec<OtherInstall>,
    pub looked: Vec<String>,
    pub system: Platform,
}

impl Default for InstallSearch {
    fn default() -> Self {
        Self {
            install: None,
            others: Vec::new(),
            looked: Vec::new(),
            system: Platform::current(),
        }
    }
}

/// The parts of a path: split at '/', and at '\' too for Windows.
fn parts(path: &str, platform: Platform) -> Vec<&str> {
    path.split(|c| c == '/' || (platform == Platform::Windows && c == '\\'))
        .filter(|part| !part.is_empty())
        .collect()
}

fn same_part(a: &str, b: &str, platform: Platform) -> bool {
    match platform {
        Platform::Windows => a.eq_ignore_ascii_case(b),
        Platform::Mac | Platform::Linux => a == b,
    }
}

/// The parts of `path` after `folder`, when `path` is inside it.
fn inside<'a>(path: &'a str, folder: &str, platform: Platform) -> Option<Vec<&'a str>> {
    let path = parts(path, platform);
    let folder = parts(folder, platform);
    if folder.is_empty() || path.len() <= folder.len() {
        return None;
    }
    let within = path
        .iter()
        .zip(&folder)
        .all(|(a, b)| same_part(a, b, platform));
    if within {
        Some(path[folder.len()..].to_vec())
    } else {
        None
    }
}

/// True when the parts of `run` appear in `path`, one after another (case-blind on Windows).
fn has_run(path: &str, run: &[&str], platform: Platform) -> bool {
    let path = parts(path, platform);
    !run.is_empty()
        && path.windows(run.len()).any(|window| {
            window
                .iter()
                .zip(run)
                .all(|(a, b)| same_part(a, b, platform))
        })
}

/// A system folder, which names no user: its path is said as it is.
fn system_path(path: &str, platform: Platform) -> bool {
    let all = parts(path, platform);
    match platform {
        Platform::Windows => all.get(1).is_some_and(|folder| {
            ["Program Files", "Program Files (x86)", "ProgramData"]
                .iter()
                .any(|system| folder.eq_ignore_ascii_case(system))
        }),
        Platform::Mac | Platform::Linux => {
            path.starts_with('/')
                && all.first().is_some_and(|folder| {
                    ["usr", "opt", "bin", "sbin", "snap", "nix"].contains(folder)
                })
        }
    }
}

/// The system user's name: the home folder's last part.
fn user_name(home: &str, platform: Platform) -> Option<&str> {
    parts(home, platform).last().copied()
}

/// True when none of `said` is the user's name (without case on Windows). A place or a
/// command is said as it is only then: a system tree can hold a folder of the user's own
/// (a per-user Nix profile, a folder in ProgramData), and a home folder can hold one named
/// like the user, and either would carry the name into the card and the stored chat line.
fn names_nobody(said: &[&str], home: &str, platform: Platform) -> bool {
    user_name(home, platform).map_or(true, |name| {
        !said.iter().any(|part| same_part(part, name, platform))
    })
}

/// A unix path part a shell takes as it is, with no quoting.
fn plain(part: &str) -> bool {
    part.chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '+' | '@' | ','))
}

/// Text PowerShell takes as it is inside double quotes: no `$`, backtick or quote to expand.
fn powershell_plain(text: &str) -> bool {
    !text.contains(['$', '`', '"', '\u{201C}', '\u{201D}', '\u{201E}'])
}

/// A POSIX shell's single-quoted text: every character as it is.
fn sh_quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', r"'\''"))
}

/// The characters PowerShell reads as a single quote: ' and the curly ones.
const POWERSHELL_SINGLE_QUOTES: [char; 5] = ['\'', '\u{2018}', '\u{2019}', '\u{201A}', '\u{201B}'];

/// PowerShell's single-quoted text: every character as it is, each quote mark doubled.
fn powershell_quote(text: &str) -> String {
    let mut quoted = String::with_capacity(text.len() + 2);
    quoted.push('\'');
    for c in text.chars() {
        if POWERSHELL_SINGLE_QUOTES.contains(&c) {
            quoted.push(c);
        }
        quoted.push(c);
    }
    quoted.push('\'');
    quoted
}

/// Where a file or folder is, in words that carry no user name: home-relative, a system
/// folder as it is, or none for a folder outside both or one whose path names the user.
/// For an install, its own file name (one of Claude Code's) is left out of that check: it
/// says nothing of the user, even one named "claude".
fn said_place(path: &str, home: &str, platform: Platform, install: bool) -> Option<String> {
    let names = |all: &[&str]| {
        let folders = match all.split_last() {
            Some((file, folders)) if install && platform.claude_names().contains(file) => folders,
            _ => all,
        };
        names_nobody(folders, home, platform)
    };
    let sep = platform.separator();
    if let Some(rest) = inside(path, home, platform) {
        return names(&rest).then(|| format!("~{sep}{}", rest.join(sep)));
    }
    if system_path(path, platform) && names(&parts(path, platform)) {
        return Some(path.to_string());
    }
    None
}

/// Where a folder is, in words that carry no user name, or none (see said_place).
pub fn folder_place(path: &str, home: &str, platform: Platform) -> Option<String> {
    said_place(path, home, platform, false)
}

/// Where the install is, in words that carry no user name.
pub fn place_of(path: &str, home: &str, platform: Platform) -> String {
    said_place(path, home, platform, true).unwrap_or_else(|| {
        let name = parts(path, platform).last().copied().unwrap_or("claude");
        format!("{name} in a folder outside your home folder")
    })
}

/// The install as a command's first word, runnable as written: in PowerShell on Windows,
/// in a POSIX shell elsewhere. A home-relative path names the home through the shell
/// (`$env:USERPROFILE`, `~`), so the command carries no user name. A folder outside the home
/// and the system's is said by name only, so its command is the bare `claude`, as the owner's
/// terminal finds it on its PATH. So is one whose path names the user.
pub fn command_of(path: &str, home: &str, platform: Platform) -> String {
    if said_place(path, home, platform, true).is_none() {
        return "claude".to_string();
    }
    let rest = inside(path, home, platform);
    match platform {
        Platform::Windows => match rest {
            Some(rest) => {
                let rest = rest.join("\\");
                if powershell_plain(&rest) {
                    format!("& \"$env:USERPROFILE\\{rest}\"")
                } else {
                    format!("& (Join-Path $env:USERPROFILE {})", powershell_quote(&rest))
                }
            }
            None if system_path(path, platform) => {
                let path = parts(path, platform).join("\\");
                if powershell_plain(&path) {
                    format!("& \"{path}\"")
                } else {
                    format!("& {}", powershell_quote(&path))
                }
            }
            None => "claude".to_string(),
        },
        Platform::Mac | Platform::Linux => match rest {
            Some(rest) if rest.iter().all(|part| plain(part)) => format!("~/{}", rest.join("/")),
            Some(rest) => format!("~/{}", sh_quote(&rest.join("/"))),
            None if system_path(path, platform) => {
                if parts(path, platform).iter().all(|part| plain(part)) {
                    path.to_string()
                } else {
                    sh_quote(path)
                }
            }
            None => "claude".to_string(),
        },
    }
}

/// How the install at `path` came onto the system. `target` is where its link points (a
/// Homebrew or npm link into the package's own folder), when it is one.
pub fn kind_of(
    path: &str,
    target: Option<&str>,
    home: &str,
    platform: Platform,
    tool: Option<PackageTool>,
) -> InstallKind {
    let seen = |run: &[&str]| {
        has_run(path, run, platform) || target.is_some_and(|t| has_run(t, run, platform))
    };
    if platform == Platform::Windows
        && (seen(&["Microsoft", "WinGet"])
            || seen(&["WinGet", "Links"])
            || seen(&["WinGet", "Packages"]))
    {
        return InstallKind::Winget;
    }
    if seen(&["Caskroom", "claude-code@latest"]) {
        return InstallKind::HomebrewLatest;
    }
    if seen(&["Caskroom", "claude-code"]) {
        return InstallKind::Homebrew;
    }
    let cmd_file = platform == Platform::Windows
        && parts(path, platform)
            .last()
            .is_some_and(|name| name.to_ascii_lowercase().ends_with(".cmd"));
    if cmd_file
        || seen(&["node_modules", "@anthropic-ai"])
        || (platform == Platform::Windows && seen(&["AppData", "Roaming", "npm"]))
    {
        return InstallKind::Npm;
    }
    let sep = platform.separator();
    let local_bin = format!("{home}{sep}.local{sep}bin");
    if !home.is_empty() && inside(path, &local_bin, platform).is_some_and(|rest| rest.len() == 1)
    {
        return InstallKind::Native;
    }
    if platform == Platform::Linux && path == "/usr/bin/claude" {
        return match tool {
            Some(PackageTool::Apt) => InstallKind::Apt,
            Some(PackageTool::Dnf) => InstallKind::Dnf,
            Some(PackageTool::Apk) => InstallKind::Apk,
            None => InstallKind::Other,
        };
    }
    InstallKind::Other
}

/// The install at `path`, in the words and commands the webview shows.
pub fn claude_install(
    path: &str,
    target: Option<&str>,
    home: &str,
    platform: Platform,
    tool: Option<PackageTool>,
) -> ClaudeInstall {
    let kind = kind_of(path, target, home, platform, tool);
    let run = command_of(path, home, platform);
    let update = match kind {
        InstallKind::Native | InstallKind::Other => format!("{run} update"),
        // PowerShell runs `npm` as npm.ps1, which Windows' default script policy stops; the
        // .cmd launcher runs under any policy (Claude Code's troubleshooting page)
        InstallKind::Npm if platform == Platform::Windows => {
            "npm.cmd install -g @anthropic-ai/claude-code@latest".to_string()
        }
        InstallKind::Npm => "npm install -g @anthropic-ai/claude-code@latest".to_string(),
        InstallKind::Homebrew => "brew upgrade claude-code".to_string(),
        InstallKind::HomebrewLatest => "brew upgrade claude-code@latest".to_string(),
        InstallKind::Winget => "winget upgrade Anthropic.ClaudeCode".to_string(),
        InstallKind::Apt => "sudo apt update && sudo apt upgrade claude-code".to_string(),
        InstallKind::Dnf => "sudo dnf upgrade claude-code".to_string(),
        InstallKind::Apk => "apk update && apk upgrade claude-code".to_string(),
    };
    ClaudeInstall {
        kind,
        place: place_of(path, home, platform),
        sign_in: format!("{run} auth login"),
        run,
        update,
        powershell: platform == Platform::Windows,
    }
}

/// The folders Claude Code's installers use, after MEW's PATH: the native installer's
/// `~/.local/bin` everywhere; on Windows npm's global folder and WinGet's links (the
/// owner's and the machine's); on a Mac Homebrew's folders; on Linux the system's. `env`
/// reads an environment variable.
pub fn known_folders(
    home: &Path,
    platform: Platform,
    env: impl Fn(&str) -> Option<PathBuf>,
) -> Vec<PathBuf> {
    let mut folders = vec![home.join(".local").join("bin")];
    match platform {
        Platform::Windows => {
            if let Some(roaming) = env("APPDATA") {
                folders.push(roaming.join("npm"));
            }
            if let Some(local) = env("LOCALAPPDATA") {
                folders.push(local.join("Microsoft").join("WinGet").join("Links"));
            }
            if let Some(programs) = env("ProgramFiles") {
                folders.push(programs.join("WinGet").join("Links"));
            }
        }
        Platform::Mac => {
            folders.push(PathBuf::from("/opt/homebrew/bin"));
            folders.push(PathBuf::from("/usr/local/bin"));
        }
        Platform::Linux => {
            folders.push(PathBuf::from("/usr/local/bin"));
            folders.push(PathBuf::from("/usr/bin"));
        }
    }
    folders
}

/// The Linux package tool that put a file in `/usr/bin`, by the tool that is there.
pub fn package_tool(exists: impl Fn(&Path) -> bool) -> Option<PackageTool> {
    if exists(Path::new("/usr/bin/apt-get")) {
        Some(PackageTool::Apt)
    } else if exists(Path::new("/usr/bin/dnf")) {
        Some(PackageTool::Dnf)
    } else if exists(Path::new("/sbin/apk")) || exists(Path::new("/usr/sbin/apk")) {
        Some(PackageTool::Apk)
    } else {
        None
    }
}

/// The installs found, in the order MEW takes them: the first in a PATH folder, then each
/// known folder's. The same file reached twice (a PATH folder that is a known one, or a link
/// to it) counts once. `exists` asks whether a file is there, `same` whether two paths are
/// one file.
pub fn find_installs(
    path_folders: &[PathBuf],
    known: &[PathBuf],
    names: &[&str],
    exists: impl Fn(&Path) -> bool,
    same: impl Fn(&Path, &Path) -> bool,
) -> Vec<PathBuf> {
    let first_in = |folder: &PathBuf| {
        names
            .iter()
            .map(|name| folder.join(name))
            .find(|candidate| exists(candidate))
    };
    let mut found: Vec<PathBuf> = Vec::new();
    if let Some(on_path) = path_folders.iter().find_map(first_in) {
        found.push(on_path);
    }
    for install in known.iter().filter_map(first_in) {
        if !found.iter().any(|seen| same(seen, &install)) {
            found.push(install);
        }
    }
    found
}

/// Where a link points, or the path itself.
fn resolved(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

/// One search on this system: the file MEW runs (it stays in the shell) and what the
/// webview gets. Only files' presence and where their links point are asked.
pub fn search_claude(
    path_folders: &[PathBuf],
    known: &[PathBuf],
    home: Option<&Path>,
    platform: Platform,
    tool: Option<PackageTool>,
) -> (Option<PathBuf>, InstallSearch) {
    let found = find_installs(
        path_folders,
        known,
        platform.claude_names(),
        |path| path.is_file(),
        |a, b| resolved(a) == resolved(b),
    );
    let home = home
        .map(|home| home.to_string_lossy().into_owned())
        .unwrap_or_default();
    let describe = |path: &Path| {
        let target = std::fs::canonicalize(path)
            .ok()
            .map(|target| target.to_string_lossy().into_owned());
        claude_install(&path.to_string_lossy(), target.as_deref(), &home, platform, tool)
    };
    let mut installs = found.iter().map(|path| describe(path));
    let install = installs.next();
    let others = installs
        .map(|other| OtherInstall {
            kind: other.kind,
            place: other.place,
        })
        .collect();
    let looked = known
        .iter()
        .filter_map(|folder| folder_place(&folder.to_string_lossy(), &home, platform))
        .collect();
    let search = InstallSearch {
        install,
        others,
        looked,
        system: platform,
    };
    (found.into_iter().next(), search)
}

#[cfg(test)]
#[path = "install_tests.rs"]
mod tests;
