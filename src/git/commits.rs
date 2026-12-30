//! The list of commits of a branch, for the timeline.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::git;

const MOST_COMMITS: usize = 200;

/// The commits of a branch, with the oldest first.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Commits {
    tip: String,
    commits: Vec<Commit>,
    cut_off: bool,
}

/// One commit. A merge has no line counts.
#[derive(Serialize, Deserialize, Debug, PartialEq)]
struct Commit {
    hash: String,
    at: u64,
    subject: String,
    lines: Option<Lines>,
}

/// How many lines a commit added and removed.
#[derive(Serialize, Deserialize, Debug, PartialEq)]
struct Lines {
    added: u32,
    removed: u32,
}

impl Commits {
    /// Only the hashes, to remember which commits the page has seen.
    pub fn into_hashes(self) -> impl Iterator<Item = String> {
        self.commits.into_iter().map(|commit| commit.hash)
    }
}

/// The newest commits that aren't in the base.
/// It asks for one more than fits, to know if older ones are left out.
pub fn list(git_folder: &Path, tip: String, base: &str) -> Result<Commits, String> {
    let one_more = format!("--max-count={}", MOST_COMMITS + 1);
    let not_in_base = format!("^{base}");
    let output = git::git_without_attributes(
        git_folder,
        &[
            "log",
            "--first-parent",
            "--diff-merges=off",
            "--reverse",
            &one_more,
            "--numstat",
            "--ignore-submodules=none",
            "--no-ext-diff",
            "--no-textconv",
            "--no-show-signature",
            "--no-color",
            "--encoding=UTF-8",
            "--format=%x00%H%x00%at%x00%p%x00%s",
            &tip,
            &not_in_base,
            "--",
        ],
    )?;
    let mut commits = read_log(&String::from_utf8_lossy(&output))?;
    let cut_off = commits.len() > MOST_COMMITS;
    if cut_off {
        commits.remove(0);
    }
    Ok(Commits {
        tip,
        commits,
        cut_off,
    })
}

/// Splits the output of `git log` into commits.
fn read_log(output: &str) -> Result<Vec<Commit>, String> {
    let fields: Vec<&str> = output.split('\0').skip(1).collect();
    fields
        .chunks(4)
        .map(|fields| read_commit(fields).ok_or("Can't read the commits from git log.".to_string()))
        .collect()
}

/// Reads one commit: hash, time, parents and subject, and then the counts per file.
fn read_commit(fields: &[&str]) -> Option<Commit> {
    let [hash, seconds, parents, rest] = fields else {
        return None;
    };
    let mut rest = rest.lines();
    let subject = rest.next().unwrap_or_default().to_string();
    let is_merge = parents.contains(' ');
    let mut lines = Lines {
        added: 0,
        removed: 0,
    };
    for file in rest {
        let mut counts = file.split('\t').map(|count| count.parse().unwrap_or(0));
        lines.added += counts.next().unwrap_or(0);
        lines.removed += counts.next().unwrap_or(0);
    }
    Some(Commit {
        hash: hash.to_string(),
        at: seconds.parse::<u64>().ok()? * 1000,
        subject,
        lines: (!is_merge).then_some(lines),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tests::empty_data_dir;
    use std::fs;
    use std::io::Write;
    use std::process::{Command, Stdio};

    #[test]
    fn the_newest_commits_are_listed_with_the_oldest_first() {
        let repo = empty_data_dir("many-commits");
        fs::create_dir_all(&repo).unwrap();
        git::git_line(&repo, &["init", "-q"]).unwrap();
        let mut import = Command::new("git")
            .args(["fast-import", "--quiet"])
            .current_dir(&repo)
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        let mut history = import.stdin.take().unwrap();
        for number in 0..=MOST_COMMITS + 1 {
            let author = format!("Test <test@localhost> {} +0000", 1_000_000 - number);
            let commit =
                format!("commit refs/heads/feat\ncommitter {author}\ndata <<E\n{number}\nE\n");
            writeln!(history, "{commit}").unwrap();
        }
        drop(history);
        assert!(import.wait().unwrap().success());

        let listed = |base: &str| {
            let commit = |name: &str| git::resolve_commit(&repo, name).unwrap();
            let listed = list(&repo.join(".git"), commit("feat"), &commit(base)).unwrap();
            let subjects = listed.commits.into_iter().map(|commit| commit.subject);
            (subjects.collect::<Vec<_>>(), listed.cut_off)
        };
        let (subjects, cut_off) = listed("feat~201");
        assert!(cut_off && subjects.len() == MOST_COMMITS);
        assert_eq!((&*subjects[0], &*subjects[199]), ("2", "201"));
        let (subjects, cut_off) = listed("feat~200");
        assert!(!cut_off && subjects.len() == MOST_COMMITS);
        fs::remove_dir_all(repo).unwrap();
    }
}
