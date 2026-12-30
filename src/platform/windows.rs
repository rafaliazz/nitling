//! The Windows side of `platform`.

use std::fs::{self, File};
use std::io::{self, IsTerminal, Write};
use std::os::windows::io::{AsHandle, AsRawHandle};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub const HOME_VARIABLE: &str = "LOCALAPPDATA";

/// Where Nitling keeps its files when nobody chose a folder.
pub fn default_data_dir() -> Option<PathBuf> {
    let local_app_data = std::env::var_os(HOME_VARIABLE)?;
    Some(Path::new(&local_app_data).join("nitling"))
}

/// Where `setup` puts the program. It isn't the data folder, so either one can be deleted without the other.
pub fn program_folder() -> Option<PathBuf> {
    let local_app_data = std::env::var_os(HOME_VARIABLE)?;
    Some(Path::new(&local_app_data).join(r"Programs\nitling"))
}

/// Makes a folder. The default place on Windows is already private to the user.
pub fn create_private_folder(folder: &Path) -> io::Result<()> {
    fs::create_dir_all(folder)
}

/// Where `wait` prints the comments. Refuses an output that nobody can read,
/// because a printed comment counts as received and would be lost.
pub fn open_output() -> Result<Box<dyn Write>, String> {
    let stdout = io::stdout();
    if stdout.is_terminal() {
        return Ok(Box::new(stdout));
    }
    if stdout.as_raw_handle().is_null() {
        return Err("The output is closed, so the comments can't be printed.".to_string());
    }
    let file = stdout.as_handle().try_clone_to_owned().map(File::from);
    match file {
        Ok(file) if !is_file_or_pipe(&file) => {
            Err("The output goes to NUL (/dev/null), so nobody would see the comments.".to_string())
        }
        Ok(file) => Ok(Box::new(file)),
        Err(error) => Err(format!("Can't use the output: {error}")),
    }
}

/// Tells files and pipes from NUL, which has no file information.
fn is_file_or_pipe(output: &File) -> bool {
    output.metadata().is_ok()
}

/// The path of this program, to start it again or to name it in a command.
pub fn own_program() -> io::Result<PathBuf> {
    std::env::current_exe()
}

/// Stops a black window from popping up for every command that we run.
pub fn without_window(command: &mut Command) -> &mut Command {
    command.creation_flags(CREATE_NO_WINDOW)
}

/// Says if a process still runs, or nothing when Windows can't tell.
pub fn is_running(process: u32) -> Option<bool> {
    let mut command = Command::new("tasklist");
    command.args(["/FI", &format!("PID eq {process}"), "/NH", "/FO", "CSV"]);
    let output = without_window(&mut command).output().ok()?;
    let listed = String::from_utf8_lossy(&output.stdout).into_owned();
    if !output.status.success() || listed.trim().is_empty() {
        return None;
    }
    Some(listed.contains(&format!("\"{process}\"")))
}

/// Starts a program that keeps running after this one ends.
/// It gets none of our open files, or whoever reads our output would wait for it too.
pub fn start_in_background(command: &mut Command) -> io::Result<()> {
    let flags = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP;
    command.inherit_handles(false);
    command
        .creation_flags(flags | CREATE_BREAKAWAY_FROM_JOB)
        .spawn()
        .or_else(|_| command.creation_flags(flags).spawn())
        .map(drop)
}

/// Nothing to do here: on Windows the page is started without open files.
pub fn close_inherited_files() {}

/// Opens the page in the default browser.
pub fn open_in_browser(address: &str) {
    let _ = Command::new("rundll32")
        .arg("url.dll,FileProtocolHandler")
        .arg(address)
        .spawn();
}

/// Turns `\` into `/`, because agents use these paths in Bash and git uses `/`.
pub fn with_slashes(path: &str) -> String {
    path.replace('\\', "/")
}

/// Understands paths from Git Bash: `/c/work` means `c:/work`.
pub fn path_from_agent(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    match text.as_bytes() {
        [b'/', drive] | [b'/', drive, b'/', ..] if drive.is_ascii_alphabetic() => {
            PathBuf::from(format!("{}:/{}", &text[1..2], text.get(3..).unwrap_or("")))
        }
        _ => path,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_from_git_bash_work() {
        let converted = |path: &str| path_from_agent(PathBuf::from(path));
        assert_eq!(
            converted("/c/work code/app"),
            PathBuf::from("c:/work code/app")
        );
        assert_eq!(converted("/d"), PathBuf::from("d:/"));
        for path in ["C:/work/app", "/code/app", "//server/app", "."] {
            assert_eq!(converted(path), PathBuf::from(path));
        }
    }

    #[test]
    fn commands_for_bash_have_no_backslashes() {
        assert_eq!(with_slashes(r"C:\it's here\data"), "C:/it's here/data");
    }
}
