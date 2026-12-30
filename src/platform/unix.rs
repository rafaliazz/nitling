//! The Linux and macOS side of `platform`.

use std::fs::{self, DirBuilder, File};
use std::io::{self, Write};
use std::os::fd::{AsFd, FromRawFd, OwnedFd, RawFd};
use std::os::unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

const ONLY_THE_USER: u32 = 0o700;
const IS_MAC: bool = cfg!(target_os = "macos");

pub const HOME_VARIABLE: &str = "HOME";

/// Where Nitling keeps its files when nobody chose a folder.
pub fn default_data_dir() -> Option<PathBuf> {
    if IS_MAC {
        return home_folder().map(|home| home.join("Library/Application Support/nitling"));
    }
    std::env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|folder| folder.is_absolute())
        .or_else(|| home_folder().map(|home| home.join(".local/share")))
        .map(|folder| folder.join("nitling"))
}

/// Where `setup` puts the program. It isn't the data folder, so either one can be deleted without the other.
pub fn program_folder() -> Option<PathBuf> {
    home_folder().map(|home| home.join(".local/lib/nitling"))
}

/// The home folder of the user, if there is a usable one.
fn home_folder() -> Option<PathBuf> {
    std::env::home_dir().filter(|home| home.is_absolute())
}

/// Makes a folder that only this user can open.
pub fn create_private_folder(folder: &Path) -> io::Result<()> {
    DirBuilder::new()
        .recursive(true)
        .mode(ONLY_THE_USER)
        .create(folder)
}

/// Where `wait` prints the comments. Refuses an output that nobody can read,
/// because a printed comment counts as received and would be lost.
pub fn open_output() -> Result<Box<dyn Write>, String> {
    let output = io::stdout().as_fd().try_clone_to_owned().map(File::from);
    match output.and_then(|output| Ok((is_dev_null(&output)?, output))) {
        Ok((false, output)) => Ok(Box::new(output)),
        Ok((true, _)) => Err(
            "The output is closed or goes to /dev/null, so the comments can't be printed."
                .to_string(),
        ),
        Err(error) => Err(format!("Can't use the output: {error}")),
    }
}

/// Also finds a closed output: Rust opens `/dev/null` in its place before `main` runs.
fn is_dev_null(output: &File) -> io::Result<bool> {
    let output = output.metadata()?;
    let dev_null = fs::metadata("/dev/null")?;
    Ok(output.file_type().is_char_device() && output.rdev() == dev_null.rdev())
}

/// The path of this program, to start it again or to name it in a command.
pub fn own_program() -> io::Result<PathBuf> {
    let program = std::path::absolute(std::env::current_exe()?)?;
    Ok(without_deleted_mark(program))
}

/// Linux adds " (deleted)" to the path when the program was built again while it ran.
fn without_deleted_mark(program: PathBuf) -> PathBuf {
    match program.to_string_lossy().strip_suffix(" (deleted)") {
        Some(rebuilt) if !program.exists() => PathBuf::from(rebuilt),
        _ => program,
    }
}

/// Nothing to do here: only Windows opens a window for a command.
pub fn without_window(command: &mut Command) -> &mut Command {
    command
}

/// Says if a process still runs, or nothing when `ps` can't tell.
/// A process that ended but was not cleaned up yet (state Z) doesn't run.
pub fn is_running(process: u32) -> Option<bool> {
    let output = Command::new("ps")
        .args(["-o", "stat=", "-p", &process.to_string()])
        .output()
        .ok()?;
    match (output.status.code(), output.stdout.trim_ascii()) {
        (Some(0), [b'Z', ..]) => Some(false),
        (Some(0), [_, ..]) => Some(true),
        (Some(1), []) if output.stderr.is_empty() => Some(false),
        _ => None,
    }
}

/// Starts a program in its own group, so it stays when the agent that started it is killed.
pub fn start_in_background(command: &mut Command) -> io::Result<()> {
    command.process_group(0).spawn().map(drop)
}

/// Closes the files that the page got from the program that started it.
/// Otherwise whoever reads those files would wait until the page stops.
pub fn close_inherited_files() {
    let Ok(open_files) = fs::read_dir("/dev/fd") else {
        return;
    };
    let numbers: Vec<RawFd> = open_files
        .flatten()
        .filter_map(|file| file.file_name().to_str()?.parse().ok())
        .collect();
    for number in numbers {
        let is_still_open = Path::new(&format!("/dev/fd/{number}")).exists();
        if number > 2 && is_still_open {
            drop(unsafe { OwnedFd::from_raw_fd(number) });
        }
    }
}

/// Opens the page in the default browser.
pub fn open_in_browser(address: &str) {
    let program = if IS_MAC { "open" } else { "xdg-open" };
    let _ = Command::new(program).arg(address).status();
}

/// Nothing to change here: paths already use `/`.
pub fn with_slashes(path: &str) -> String {
    path.to_string()
}

/// Nothing to change here: only Git Bash on Windows writes paths in another way.
pub fn path_from_agent(path: PathBuf) -> PathBuf {
    path
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;
    use std::time::Duration;

    #[test]
    fn a_process_that_ended_is_not_running_before_its_parent_looked() {
        let mut child = Command::new("sleep").arg("60").spawn().unwrap();
        assert_eq!(is_running(child.id()), Some(true));
        child.kill().unwrap();
        for _ in 0..50 {
            if is_running(child.id()) == Some(false) {
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
        assert_eq!(is_running(child.id()), Some(false));
        child.wait().unwrap();
        assert_eq!(is_running(child.id()), Some(false));
    }

    #[test]
    fn commands_name_the_new_program_after_it_was_built_again() {
        let folder = std::env::temp_dir().join(format!("nitling-deleted-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let marked = folder.join("nitling (deleted)");
        assert_eq!(without_deleted_mark(marked.clone()), folder.join("nitling"));
        fs::write(&marked, "").unwrap();
        assert_eq!(without_deleted_mark(marked.clone()), marked);
        fs::remove_dir_all(folder).unwrap();
    }
}
