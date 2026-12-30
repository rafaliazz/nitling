//! How Nitling runs git, with settings that the reviewed repo can't change.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::platform;
use crate::storage::random;

const CONFIG_WE_SET: [&str; 11] = [
    "--no-pager",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.attributesFile=",
    "-c",
    "diff.orderFile=/dev/null",
    "-c",
    "advice.graftFileDeprecated=false",
    "-c",
    "core.bigFileThreshold=5m",
];
const VARIABLES_OF_THE_CALLER: [&str; 7] = [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_NAMESPACE",
];

/// Runs git and gives the first line of its answer.
pub fn git_line(worktree: &Path, arguments: &[&str]) -> Result<String, String> {
    let output = git(worktree, arguments)?;
    let output = String::from_utf8_lossy(&output);
    Ok(output.lines().next().unwrap_or_default().to_string())
}

/// Runs git in a folder and gives everything it printed.
pub fn git(worktree: &Path, arguments: &[&str]) -> Result<Vec<u8>, String> {
    git_with(worktree, None, arguments)
}

/// Like `git`, but can also use objects that aren't in the repo.
pub fn git_with(
    worktree: &Path,
    extra_objects: Option<&ExtraObjects>,
    arguments: &[&str],
) -> Result<Vec<u8>, String> {
    run(command(worktree, extra_objects)?, worktree, arguments)
}

/// Runs git so that a branch can't hide its files with a `.gitattributes` file.
pub fn git_without_attributes(git_folder: &Path, arguments: &[&str]) -> Result<Vec<u8>, String> {
    run(
        command_without_attributes(git_folder)?,
        git_folder,
        arguments,
    )
}

/// Runs git without the filter programs in the settings. Git starts those to compare a changed file.
/// Their names can have any sign in them, so they go in variables and not in `-c`.
pub fn git_without_filters(worktree: &Path, arguments: &[&str]) -> Result<Vec<u8>, String> {
    let names = git(worktree, &["config", "--list", "--name-only", "--null"])?;
    let names = String::from_utf8(names)
        .map_err(|_| "A name in the git settings isn't text.".to_string())?;
    let mut command = command(worktree, None)?;
    let mut count = 0;
    for name in names
        .split_terminator('\0')
        .filter(|name| name.starts_with("filter."))
    {
        let value = if name.ends_with(".required") {
            "false"
        } else {
            ""
        };
        command
            .env(format!("GIT_CONFIG_KEY_{count}"), name)
            .env(format!("GIT_CONFIG_VALUE_{count}"), value);
        count += 1;
    }
    command.env("GIT_CONFIG_COUNT", count.to_string());
    run(command, worktree, arguments)
}

/// Runs a prepared command. When git fails, its own message says why.
fn run(mut command: Command, folder: &Path, arguments: &[&str]) -> Result<Vec<u8>, String> {
    let output = command
        .args(arguments)
        .output()
        .map_err(|error| format!("Can't run git in {}: {error}", folder.display()))?;

    if output.status.success() {
        return Ok(output.stdout);
    }
    let reason = String::from_utf8_lossy(&output.stderr);
    Err(format!(
        "git {} failed in {}: {}",
        arguments[0],
        folder.display(),
        reason.trim()
    ))
}

/// A git command that writes nothing to the repo and downloads nothing.
/// It also ignores settings that would make a commit look different from what it really has.
pub fn command(worktree: &Path, extra_objects: Option<&ExtraObjects>) -> Result<Command, String> {
    if !worktree.is_dir() {
        return Err(format!("There is no folder {}.", worktree.display()));
    }
    let mut command = Command::new("git");
    for name in VARIABLES_OF_THE_CALLER {
        command.env_remove(name);
    }
    command
        .args(CONFIG_WE_SET)
        .current_dir(worktree)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_NO_REPLACE_OBJECTS", "1")
        .env("GIT_GRAFT_FILE", "/dev/null");
    platform::without_window(&mut command);
    if let Some(objects) = extra_objects {
        command
            .env("GIT_DIR", &objects.folder)
            .env("GIT_ALTERNATE_OBJECT_DIRECTORIES", &objects.of_repo)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1");
    }
    Ok(command)
}

/// Git reads `.gitattributes` from the checked out files, the index or HEAD.
/// So this runs in the .git folder, with an index that doesn't exist and an empty `attr.tree`.
pub fn command_without_attributes(git_folder: &Path) -> Result<Command, String> {
    let mut command = command(git_folder, None)?;
    command
        .args(["-c", "attr.tree="])
        .env("GIT_DIR", git_folder)
        .env("GIT_INDEX_FILE", git_folder.join("no-index-for-nitling"));
    Ok(command)
}

/// A temporary folder for new git objects, so that they never end up in the reviewed repo.
pub struct ExtraObjects {
    folder: PathBuf,
    of_repo: String,
}

impl ExtraObjects {
    /// Makes the folder. Git can still read the objects of the repo through it.
    pub fn new(worktree: &Path) -> Result<Self, String> {
        let arguments = [
            "rev-parse",
            "--show-object-format",
            "--path-format=absolute",
            "--git-path",
            "objects",
        ];
        let output = git(worktree, &arguments)?;
        let output = String::from_utf8_lossy(&output);
        let (format, of_repo) = output
            .trim_end()
            .split_once('\n')
            .ok_or("git didn't say where it keeps its objects.")?;
        let folder = std::env::temp_dir().join(format!("nitling-objects-{}", random::hex(16)?));
        platform::create_private_folder(&folder)
            .map_err(|error| format!("Can't make the folder {}: {error}", folder.display()))?;
        let objects = Self {
            folder,
            of_repo: format!("\"{of_repo}\""),
        };
        let format = format!("--object-format={format}");
        let arguments = ["init", "-q", "--bare", "--template=", &format, "."];
        git(&objects.folder, &arguments)?;
        Ok(objects)
    }
}

impl Drop for ExtraObjects {
    /// Takes the temporary folder away again.
    fn drop(&mut self) {
        if let Err(error) = fs::remove_dir_all(&self.folder) {
            eprintln!("Can't remove {}: {error}", self.folder.display());
        }
    }
}
