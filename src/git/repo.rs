//! Questions about the branches and commits of a repo.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde::{Deserialize, Serialize};

use super::command::{command, git, git_line};

/// A branch, and the folders where it can be found.
#[derive(Serialize, Deserialize)]
pub struct CheckedOut {
    pub repo: String,
    pub git_folder: PathBuf,
    pub worktree: PathBuf,
    pub branch: String,
}

impl CheckedOut {
    /// Reads from the .git folder instead, for a branch whose worktree is gone.
    pub fn use_repo_folder(&mut self) {
        let folder = self.plain_git_folder();
        if folder.is_dir() {
            self.worktree = folder;
        }
    }

    /// The main folder of the repo. The page groups the branches by it.
    pub fn repo_folder(&self) -> PathBuf {
        let folder = self.plain_git_folder();
        match folder.parent() {
            Some(repo) if folder.ends_with(".git") => repo.to_path_buf(),
            _ => folder,
        }
    }

    /// The .git folder in a form that git can open.
    /// A full path on Windows can start with `\\?\`, and git can't always open that.
    pub fn plain_git_folder(&self) -> PathBuf {
        let folder = self.git_folder.to_string_lossy();
        match folder.strip_prefix(r"\\?\UNC\") {
            Some(shared) => PathBuf::from(format!(r"\\{shared}")),
            None => PathBuf::from(folder.strip_prefix(r"\\?\").unwrap_or(&folder)),
        }
    }
}

/// Finds out which branch and repo a folder belongs to.
pub fn read_checked_out(worktree: &Path) -> Result<CheckedOut, String> {
    let branch = git_line(worktree, &["branch", "--show-current"])?;
    if branch.is_empty() {
        return Err(format!(
            "No branch is checked out in {}. Switch to one first.",
            worktree.display()
        ));
    }
    let root = git_line(worktree, &["rev-parse", "--show-toplevel"])?;
    let git_folder = git_line(
        worktree,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?;
    let git_folder = std::fs::canonicalize(&git_folder)
        .map_err(|error| format!("Can't open {git_folder}: {error}"))?;
    let repo_folder = if git_folder.ends_with(".git") {
        git_folder.parent().unwrap_or(&git_folder)
    } else {
        &git_folder
    };
    let repo = repo_folder.file_name().unwrap_or_default();

    Ok(CheckedOut {
        repo: repo.to_string_lossy().to_string(),
        git_folder,
        worktree: PathBuf::from(root),
        branch,
    })
}

/// The newest commit of every branch, in one git call.
pub fn latest_commits(worktree: &Path) -> Result<HashMap<String, String>, String> {
    let format = "--format=%(objectname) %(refname:lstrip=2)";
    let output = git(worktree, &["for-each-ref", format, "refs/heads"])?;
    Ok(String::from_utf8_lossy(&output)
        .lines()
        .filter_map(|line| line.split_once(' '))
        .map(|(commit, branch)| (branch.to_string(), commit.to_string()))
        .collect())
}

/// The newest commit of one branch.
pub fn latest_commit(worktree: &Path, branch: &str) -> Result<String, String> {
    resolve_commit(worktree, &format!("refs/heads/{branch}"))
}

/// Turns a name like `main` or `HEAD~2` into a commit.
/// The name can never be read as an option of git.
pub fn resolve_commit(worktree: &Path, reference: &str) -> Result<String, String> {
    let commit = format!("{reference}^{{commit}}");
    git_line(
        worktree,
        &["rev-parse", "--verify", "--end-of-options", &commit],
    )
    .map_err(|error| format!("Can't find {reference}. {error}"))
}

/// Says if a commit is part of the history of another one.
pub fn has_commit(worktree: &Path, tip: &str, commit: &str) -> Result<bool, String> {
    let status = command(worktree, None)?
        .args(["merge-base", "--is-ancestor", commit, tip])
        .stderr(Stdio::null())
        .status()
        .map_err(|error| format!("Can't run git in {}: {error}", worktree.display()))?;
    match status.code() {
        Some(0) => Ok(true),
        Some(1) => Ok(false),
        _ => Err(format!("git can't compare {commit} with {tip}.")),
    }
}

/// The first line of the newest commit message. It is the title when nobody gives one.
pub fn last_subject(worktree: &Path, branch: &str) -> Result<String, String> {
    let commit = latest_commit(worktree, branch)?;
    git_line(
        worktree,
        &["log", "-1", "--no-show-signature", "--format=%s", &commit],
    )
}

/// Chooses what to compare with when nobody said it: the default branch,
/// or a branch on the page that this one is built on. The one with the fewest new commits wins.
pub fn closest_base(
    worktree: &Path,
    branch: &str,
    on_page: &[String],
) -> Result<(String, &'static str), String> {
    let tip = latest_commit(worktree, branch)?;
    let default_branch = git_line(worktree, &["rev-parse", "--abbrev-ref", "origin/HEAD"])
        .into_iter()
        .chain(["main", "master", "development"].map(str::to_string))
        .filter(|name| name != branch)
        .find_map(|name| {
            let commit = resolve_commit(worktree, &name).ok()?;
            let (_, ahead) = distance(worktree, &commit, &tip).ok()?;
            Some((ahead, name, "the default branch"))
        });
    let stacked_on = on_page.iter().filter_map(|name| {
        let commit = latest_commit(worktree, name).ok()?;
        let (behind, ahead) = distance(worktree, &commit, &tip).ok()?;
        let reason = "the closest branch on the page";
        (behind == 0 && ahead > 0).then(|| (ahead, name.clone(), reason))
    });
    let (ahead, name, reason) = default_branch
        .into_iter()
        .chain(stacked_on)
        .min_by_key(|(ahead, ..)| *ahead)
        .ok_or(format!(
            "Can't tell which branch {branch} came from. Say which one to compare with."
        ))?;
    if ahead == 0 {
        return Err(format!(
            "{branch} has no commits that {name} doesn't have. Commit your changes first, or give the folder where \
             your own branch is checked out."
        ));
    }
    Ok((name, reason))
}

/// How many commits each side has that the other one doesn't.
fn distance(worktree: &Path, from: &str, to: &str) -> Result<(u32, u32), String> {
    let both = format!("{from}...{to}");
    let counts = git_line(worktree, &["rev-list", "--left-right", "--count", &both])?;
    counts
        .split_once('\t')
        .and_then(|(behind, ahead)| Some((behind.parse().ok()?, ahead.parse().ok()?)))
        .ok_or(format!("Can't read this from git rev-list: {counts}"))
}
