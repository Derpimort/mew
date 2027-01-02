//! The copy of the week the owner asks for (task 307): Settings' "download" and the chat
//! line's "download a copy". The shell writes the file itself, so MEW knows where it landed
//! and whether the write did. Kept free of Tauri so its order can be tested: the shell hands
//! in the folders it resolved.

use std::{
    fs::{File, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
};

/// The most copies one day's name takes: "mew-backup-<day> (99).json" is the last.
pub const COPIES_A_DAY: u32 = 99;

/// The folder a copy goes to, with the words stored text uses for it. The words are fixed,
/// never the path, which carries the system user's name.
#[derive(Debug, Eq, PartialEq)]
pub struct CopyFolder {
    pub path: PathBuf,
    pub words: &'static str,
}

/// The day in the one name the webview asks for, "mew-backup-YYYY-MM-DD.json". Any other name
/// (a path, a folder part, another file) answers None, so the webview names no file of its own.
pub fn copy_day(name: &str) -> Option<&str> {
    let day = name.strip_prefix("mew-backup-")?.strip_suffix(".json")?;
    let shaped = day.len() == 10
        && day.bytes().enumerate().all(|(i, c)| match i {
            4 | 7 => c == b'-',
            _ => c.is_ascii_digit(),
        });
    shaped.then_some(day)
}

/// The n-th name for a day's copy: the asked name first, then "mew-backup-<day> (2).json" on.
pub fn copy_name(day: &str, n: u32) -> String {
    if n <= 1 {
        format!("mew-backup-{day}.json")
    } else {
        format!("mew-backup-{day} ({n}).json")
    }
}

/// Where a copy goes: the Downloads folder when this computer has one, else Documents/MEW, the
/// backups' own folder, made when it is missing.
pub fn copy_folder(
    downloads: Option<PathBuf>,
    documents: Option<PathBuf>,
) -> io::Result<CopyFolder> {
    if let Some(path) = downloads.filter(|d| d.is_dir()) {
        return Ok(CopyFolder { path, words: "Downloads" });
    }
    let Some(documents) = documents else {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "the Downloads and Documents folders are out of reach",
        ));
    };
    let path = documents.join("MEW");
    std::fs::create_dir_all(&path)?;
    Ok(CopyFolder { path, words: "Documents/MEW" })
}

/// Writes `contents` as a new file in `folder`, under the first free name for `day`. A file
/// that is there already is never opened, let alone written over (create_new), so a second copy
/// the same day takes "(2)". The write is synced before the path comes back; one that fails
/// part way takes its own new file away again, so a copy MEW names holds everything.
pub fn save_copy(folder: &Path, day: &str, contents: &str) -> io::Result<PathBuf> {
    for n in 1..=COPIES_A_DAY {
        let path = folder.join(copy_name(day, n));
        let mut file = match create_private(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        };
        return match file
            .write_all(contents.as_bytes())
            .and_then(|()| file.sync_all())
        {
            Ok(()) => Ok(path),
            Err(e) => {
                drop(file);
                let _ = std::fs::remove_file(&path);
                Err(e)
            }
        };
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        format!("the folder holds {COPIES_A_DAY} copies from that day already"),
    ))
}

/// A new file, readable by the owner's account alone on macOS and Linux (0600 from the moment
/// it exists, as write_private makes the shell's other files). On Windows it takes the access
/// of the folder it is in, the owner's profile, as the backups in Documents/MEW do.
fn create_private(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

/// The path this run saved under `file`, the newest first: the only paths "show in folder"
/// reveals. A name this run did not save (a path, a copy from before MEW started) finds none.
pub fn saved_path<'a>(saved: &'a [PathBuf], file: &str) -> Option<&'a PathBuf> {
    saved
        .iter()
        .rev()
        .find(|path| path.file_name().is_some_and(|name| name == file))
}
