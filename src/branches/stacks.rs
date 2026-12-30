//! Finds out which branches are built on top of each other.

use std::collections::HashMap;
use std::sync::Mutex;

use super::on_page::ListedBranch;
use crate::git;

const SHORTEST_COMMIT: usize = 7;

/// Answers of git that were asked before. They never change for the same two commits.
#[derive(Default)]
pub struct KnownAncestors(Mutex<HashMap<(String, String), bool>>);

/// Fills in for every branch which one lies below it, and if that one has new commits.
pub fn find(branches: &mut [ListedBranch], known: &KnownAncestors) {
    for index in 0..branches.len() {
        let branch = &branches[index];
        let Some(below) = branches
            .iter()
            .find(|other| other.id != branch.id && is_base_of(other, branch))
        else {
            continue;
        };
        let moved_on = match (&below.commit, &branch.commit) {
            (Some(below), Some(tip)) => !known.has_commit(branch, tip, below),
            _ => false,
        };
        let below = below.id.clone();
        branches[index].stacked_on = Some(below);
        branches[index].below_moved_on = moved_on;
    }
}

/// Says if a branch is compared with this one, by its name or by its newest commit.
fn is_base_of(below: &ListedBranch, branch: &ListedBranch) -> bool {
    let base = branch.base.as_str();
    let name = ["refs/heads/", "refs/remotes/origin/", "origin/"]
        .iter()
        .find_map(|start| base.strip_prefix(start))
        .unwrap_or(base);
    let is_commit = base.len() >= SHORTEST_COMMIT
        && below
            .commit
            .as_ref()
            .is_some_and(|tip| tip.starts_with(base));
    below.git_folder == branch.git_folder
        && !below.name.is_empty()
        && (below.name == name || is_commit)
}

impl KnownAncestors {
    /// Says if a branch has this commit. When git can't tell, there is no warning.
    fn has_commit(&self, branch: &ListedBranch, tip: &str, commit: &str) -> bool {
        let both = (tip.to_string(), commit.to_string());
        let lock = || self.0.lock().unwrap_or_else(|broken| broken.into_inner());
        if let Some(known) = lock().get(&both) {
            return *known;
        }
        match git::has_commit(&branch.worktree, tip, commit) {
            Ok(has_commit) => {
                lock().insert(both, has_commit);
                has_commit
            }
            Err(_) => true,
        }
    }
}
