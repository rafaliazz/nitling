//! Finds lines that a branch higher in the stack rewrites, so you don't review them for nothing.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;

use serde::Serialize;

use super::on_page::ListedBranch;
use crate::git::{self, Place};

/// The rewritten lines for each file, at the commit that the page shows.
#[derive(Serialize)]
pub struct Rewritten {
    commit: String,
    files: BTreeMap<String, Vec<Block>>,
}

/// Some lines in a row, which branch rewrote them, and where that place is now.
#[derive(Serialize)]
struct Block {
    start: u32,
    end: u32,
    by: String,
    now: Place,
}

/// Compares the shown commit with every branch above it.
/// A line only counts when it also stays gone in the branches on top of the one that rewrote it.
pub fn find(listed: &[ListedBranch], id: &str, shown: &str) -> Result<Rewritten, String> {
    let mut files: BTreeMap<String, Vec<Block>> = BTreeMap::new();
    let commit = shown.to_string();
    let stack = with_all_above(listed, id);
    let own = stack.first().filter(|_| stack.len() > 1);
    let Some((own, tip)) = own.and_then(|own| Some((own, own.commit.as_ref()?))) else {
        return Ok(Rewritten { commit, files });
    };
    let trees = trees_with(&own.worktree, tip)?;
    let (compared, new_trees): (Vec<&ListedBranch>, Vec<&str>) = stack
        .iter()
        .filter_map(|branch| Some((branch, trees.get(branch.commit.as_ref()?)?.as_str())))
        .unzip();
    if compared.len() < 2 {
        return Ok(Rewritten { commit, files });
    }

    let old_tree = git::git_line(&own.worktree, &["rev-parse", &format!("{shown}^{{tree}}")])?;
    let gone = git::find_gone_lines(&own.git_folder, &old_tree, &new_trees)?;
    let later: Vec<Vec<usize>> = (0..compared.len())
        .map(|index| with_later(&compared, index))
        .collect();
    let (gone_in_own, gone_above) = gone.split_first().ok_or("No branch was compared.")?;
    let lines: BTreeSet<&(String, u32)> = gone_above.iter().flat_map(BTreeMap::keys).collect();
    for line in lines {
        let stays_gone =
            |index: &usize| later[*index].iter().all(|at| gone[*at].contains_key(line));
        if gone_in_own.contains_key(line) {
            continue;
        }
        if let Some(mut first) = (1..compared.len()).find(stays_gone) {
            let is_gone = |at: &usize| gone[*at].contains_key(line);
            while let Some(lower) = below(&compared, first).filter(is_gone) {
                first = lower;
            }
            let (path, number) = line;
            let blocks = files.entry(path.clone()).or_default();
            add_line(blocks, *number, &compared[first].id, &gone[first][line]);
        }
    }
    Ok(Rewritten { commit, files })
}

/// The branch itself, and then everything that is stacked on it.
fn with_all_above<'a>(listed: &'a [ListedBranch], id: &str) -> Vec<&'a ListedBranch> {
    let mut stack: Vec<&ListedBranch> = listed.iter().filter(|branch| branch.id == id).collect();
    let mut next = 0;
    while next < stack.len() {
        for branch in listed {
            let is_known = stack.iter().any(|known| known.id == branch.id);
            if branch.stacked_on.as_ref() == Some(&stack[next].id) && !is_known {
                stack.push(branch);
            }
        }
        next += 1;
    }
    stack
}

/// The content (tree) of every branch that has this commit.
/// A branch above without the newest commit isn't there, because it would show false changes.
fn trees_with(worktree: &Path, commit: &str) -> Result<HashMap<String, String>, String> {
    let contains = format!("--contains={commit}");
    let format = "--format=%(objectname) %(tree)";
    let output = git::git(worktree, &["for-each-ref", &contains, format, "refs/heads"])?;
    Ok(String::from_utf8_lossy(&output)
        .lines()
        .filter_map(|line| line.split_once(' '))
        .map(|(commit, tree)| (commit.to_string(), tree.to_string()))
        .collect())
}

/// A branch and all branches on top of it. One that is behind doesn't count.
fn with_later(compared: &[&ListedBranch], index: usize) -> Vec<usize> {
    let mut later = vec![index];
    for (other, branch) in compared.iter().enumerate().skip(index + 1) {
        let is_on_top = later
            .iter()
            .any(|below| branch.stacked_on.as_ref() == Some(&compared[*below].id));
        if is_on_top && !branch.below_moved_on {
            later.push(other);
        }
    }
    later
}

/// The branch directly below, unless that one has moved on.
fn below(compared: &[&ListedBranch], index: usize) -> Option<usize> {
    let branch = compared[index];
    if branch.below_moved_on {
        return None;
    }
    compared[..index]
        .iter()
        .position(|other| branch.stacked_on.as_ref() == Some(&other.id))
}

/// Makes the last block longer when the line fits there, or starts a new one.
fn add_line(blocks: &mut Vec<Block>, line: u32, by: &str, now: &Place) {
    match blocks.last_mut() {
        Some(last) if last.end + 1 == line && last.by == by && last.now == *now => last.end = line,
        _ => blocks.push(Block {
            start: line,
            end: line,
            by: by.to_string(),
            now: now.clone(),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tests::empty_data_dir;
    use crate::branches::{self, KnownAncestors};
    use std::fs;
    use std::path::PathBuf;

    const START: &str = "fn total() {|one();|two();|}|three();|four();";

    struct Stack {
        repo: PathBuf,
        data_dir: PathBuf,
    }

    impl Stack {
        fn new(test_name: &str) -> Self {
            let data_dir = empty_data_dir(test_name);
            let repo = data_dir.join("repo");
            fs::create_dir_all(&repo).unwrap();
            let stack = Self { repo, data_dir };
            stack.git(&["init", "-q", "-b", "main"]);
            stack.git(&["config", "core.autocrlf", "false"]);
            stack.commit("other.txt", "other");
            stack.branch("low", "main", START);
            stack
        }

        fn git(&self, arguments: &[&str]) -> String {
            let own = ["-c", "user.name=Test", "-c", "user.email=test@localhost"];
            let own = [&own[..], &["-c", "commit.gpgsign=false"], arguments].concat();
            git::git_line(&self.repo, &own).unwrap()
        }

        fn commit(&self, path: &str, lines: &str) {
            let text = format!("{}\n", lines.replace('|', "\n"));
            fs::write(self.repo.join(path), text).unwrap();
            self.git(&["add", "-A"]);
            self.git(&["commit", "-q", "--allow-empty", "-m", "change"]);
        }

        fn branch(&self, name: &str, base: &str, lines: &str) {
            self.git(&["switch", "-q", "-c", name, base]);
            self.commit("a.rs", lines);
            let source = git::read_checked_out(&self.repo).unwrap();
            branches::add(&self.data_dir, source, base, name).unwrap();
        }

        fn found(&self, shown: &str) -> Vec<String> {
            let known = KnownAncestors::default();
            let listed = branches::list_for_page(&self.data_dir, &known).unwrap();
            let shown = self.git(&["rev-parse", shown]);
            let files = find(&listed, "repo-low", &shown).unwrap().files;
            let describe = |(path, block): (&String, &Block)| {
                let Block {
                    start,
                    end,
                    by,
                    now,
                } = block;
                let place = now.path.as_deref().unwrap_or("nowhere");
                format!("{path} {start}-{end} {by} {place}:{}", now.line)
            };
            files
                .iter()
                .flat_map(|(path, blocks)| blocks.iter().map(move |block| (path, block)))
                .map(describe)
                .collect()
        }
    }

    impl Drop for Stack {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.data_dir);
        }
    }

    #[test]
    fn the_first_branch_that_rewrites_a_line_is_named() {
        let stack = Stack::new("rewritten");
        stack.branch("middle", "low", "fn total() {|one();|2();|}|3();|four();");
        stack.branch("high", "middle", "fn total() {|one();|zwei();|}|4();");
        let expected = [
            "a.rs 3-3 repo-middle a.rs:3",
            "a.rs 5-5 repo-middle a.rs:5",
            "a.rs 6-6 repo-high a.rs:5",
        ];
        assert_eq!(stack.found("low"), expected);
    }

    #[test]
    fn a_removed_function_is_one_block_with_its_brace() {
        let stack = Stack::new("removed-later");
        stack.branch("high", "low", "four();");
        assert_eq!(stack.found("low"), ["a.rs 1-5 repo-high a.rs:1"]);
        stack.git(&["rm", "-q", "a.rs"]);
        stack.git(&["commit", "-q", "-m", "change"]);
        assert_eq!(stack.found("low"), ["a.rs 1-6 repo-high nowhere:1"]);
    }

    #[test]
    fn a_line_that_only_moved_is_not_rewritten() {
        let stack = Stack::new("moved-later");
        stack.branch("high", "low", "fn total() {|    two();|one();|}|four();");
        stack.commit("b.rs", "three();");
        assert_eq!(stack.found("low"), [""; 0]);
    }

    #[test]
    fn a_renamed_file_is_followed() {
        let stack = Stack::new("renamed-later");
        stack.branch("high", "low", START);
        stack.git(&["mv", "a.rs", "new name.rs"]);
        let changed = START.replace("two", "2");
        stack.commit("new name.rs", &changed);
        assert_eq!(stack.found("low"), ["a.rs 3-3 repo-high new name.rs:3"]);
    }

    #[test]
    fn one_side_of_a_fork_is_enough() {
        let stack = Stack::new("fork");
        stack.branch("left", "low", START);
        stack.branch("right", "low", &START.replace("two", "2"));
        assert_eq!(stack.found("low"), ["a.rs 3-3 repo-right a.rs:3"]);
    }

    #[test]
    fn a_line_put_back_on_one_side_of_a_fork_names_the_branch_below_it() {
        let stack = Stack::new("fork-above");
        let changed = START.replace("two", "2");
        stack.branch("middle", "low", &changed);
        stack.branch("left", "middle", START);
        stack.branch("right", "middle", &format!("new();|{changed}"));
        assert_eq!(stack.found("low"), ["a.rs 3-3 repo-middle a.rs:3"]);
    }

    #[test]
    fn a_branch_above_without_the_newest_commit_says_nothing() {
        let stack = Stack::new("moved-on");
        stack.branch("high", "low", "all new();");
        assert_eq!(stack.found("low").len(), 1);
        stack.git(&["switch", "-q", "low"]);
        stack.commit("other.txt", "changed");
        assert_eq!(stack.found("low"), [""; 0]);
    }

    #[test]
    fn a_line_that_is_put_back_is_not_rewritten() {
        let stack = Stack::new("put-back");
        let without_two = START.replace("two", "2");
        stack.branch("middle", "low", &without_two.replace("one", "1"));
        stack.branch("high", "middle", &without_two);
        assert_eq!(stack.found("low"), ["a.rs 3-3 repo-middle a.rs:2"]);
    }

    #[test]
    fn what_the_branch_rewrote_itself_is_not_blamed_on_another() {
        let stack = Stack::new("earlier-commit");
        let own = START.replace("one", "1");
        stack.commit("a.rs", &own);
        stack.branch("high", "low", &own.replace("two", "2"));
        assert_eq!(stack.found("low~1"), ["a.rs 3-3 repo-high a.rs:2"]);
    }
}
