//! The copy of the week the owner asks for (task 307). RED: today's behaviour stands in, the
//! shell writes no copy of its own; these stubs only let the rows run.

use std::{
    io,
    path::{Path, PathBuf},
};

pub const COPIES_A_DAY: u32 = 99;

#[derive(Debug, Eq, PartialEq)]
pub struct CopyFolder {
    pub path: PathBuf,
    pub words: &'static str,
}

pub fn copy_day(name: &str) -> Option<&str> {
    Some(name)
}

pub fn copy_name(day: &str, _n: u32) -> String {
    format!("mew-backup-{day}.json")
}

pub fn copy_folder(
    downloads: Option<PathBuf>,
    documents: Option<PathBuf>,
) -> io::Result<CopyFolder> {
    let path = downloads
        .or(documents)
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "none"))?;
    Ok(CopyFolder { path, words: "Downloads" })
}

pub fn save_copy(folder: &Path, day: &str, contents: &str) -> io::Result<PathBuf> {
    let path = folder.join(copy_name(day, 1));
    std::fs::write(&path, contents)?;
    Ok(path)
}

pub fn saved_path<'a>(saved: &'a [PathBuf], _file: &str) -> Option<&'a PathBuf> {
    saved.first()
}
