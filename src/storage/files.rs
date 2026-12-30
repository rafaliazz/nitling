//! Reading and writing JSON files. Several Nitling processes use the same folder at the same time.

use std::fmt;
use std::fs::{self, File, ReadDir};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::de::DeserializeOwned;
use serde::{Serialize, Serializer};

/// A moment, in nanoseconds since 1970. It is part of the name of many files.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub struct Time(pub u128);

impl Time {
    /// The time of the computer's clock.
    pub fn now() -> Self {
        let since_1970 = SystemTime::now().duration_since(UNIX_EPOCH);
        Self(since_1970.unwrap_or_default().as_nanos())
    }

    /// The same moment as the page uses it.
    pub fn milliseconds(self) -> u64 {
        (self.0 / 1_000_000) as u64
    }
}

impl fmt::Display for Time {
    /// Always 32 digits, so that sorting the file names also sorts them by time.
    fn fmt(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
        write!(formatter, "{:032}", self.0)
    }
}

impl Serialize for Time {
    /// The page gets milliseconds, like JavaScript uses.
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_u64(self.milliseconds())
    }
}

/// A locked file. The lock is gone as soon as this value is dropped.
pub struct Lock(pub File);

impl Drop for Lock {
    /// Closing the file isn't enough: on Unix, a git that is just starting has a copy of our open files,
    /// and that would keep the lock for a moment.
    fn drop(&mut self) {
        let _ = self.0.unlock();
    }
}

/// The times in a file name like `sent.received.json`, with the oldest first.
pub fn times_in_name(file: &Path) -> Vec<Time> {
    let name = file.file_stem().unwrap_or_default().to_string_lossy();
    name.split('.')
        .map_while(|part| part.split('-').next()?.parse().ok())
        .map(Time)
        .collect()
}

/// Writes a whole file or nothing: other processes never see half a file.
pub fn write_json(finished: &Path, value: &impl Serialize) -> io::Result<()> {
    let unfinished = finished.with_extension(format!("{}.tmp", std::process::id()));
    let written = write_all(&unfinished, value).and_then(|()| fs::rename(&unfinished, finished));
    if written.is_err() {
        let _ = fs::remove_file(unfinished);
    }
    written
}

/// Writes the value and waits until it is really on the disk.
fn write_all(file: &Path, value: &impl Serialize) -> io::Result<()> {
    let mut file = File::create(file)?;
    file.write_all(&serde_json::to_vec_pretty(value)?)?;
    file.sync_all()
}

/// Reads a value back from its file.
pub fn read_json<T: DeserializeOwned>(file: &Path) -> io::Result<T> {
    Ok(serde_json::from_slice(&fs::read(file)?)?)
}

/// The finished files in a folder, sorted by name. A missing folder has no files.
pub fn json_files(folder: &Path) -> io::Result<Vec<PathBuf>> {
    files_with_extension(folder, "json")
}

/// Clears away files that a failed write left behind.
pub fn remove_unfinished(folder: &Path) -> io::Result<()> {
    for file in files_with_extension(folder, "tmp")? {
        fs::remove_file(file)?;
    }
    Ok(())
}

/// Tries a few times, because Windows refuses a folder for a moment while it is being removed.
fn open_folder(folder: &Path) -> io::Result<ReadDir> {
    for _ in 0..5 {
        match fs::read_dir(folder) {
            Err(error) if error.kind() == io::ErrorKind::PermissionDenied => {
                thread::sleep(Duration::from_millis(20));
            }
            opened => return opened,
        }
    }
    fs::read_dir(folder)
}

/// The files in a folder with this ending, sorted by name.
fn files_with_extension(folder: &Path, wanted: &str) -> io::Result<Vec<PathBuf>> {
    let entries = match open_folder(folder) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        entries => entries?,
    };
    let mut files = Vec::new();
    for entry in entries {
        let path = entry?.path();
        if path
            .extension()
            .is_some_and(|extension| extension == wanted)
        {
            files.push(path);
        }
    }
    files.sort();
    Ok(files)
}
