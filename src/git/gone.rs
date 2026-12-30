//! Finds lines of one version that are gone in other versions.

use std::collections::{BTreeMap, HashSet};
use std::io::{Read, Write};
use std::path::Path;
use std::process::Stdio;

use serde::Serialize;

use super::command::command_without_attributes;

const TOO_SHORT_TO_KNOW: usize = 3;
const LARGEST_COMPARISON: u64 = 64 * 1024 * 1024;

pub type GoneLines = BTreeMap<(String, u32), Place>;

/// Where a gone line was, seen in the new version.
#[derive(Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub path: Option<String>,
    pub line: u32,
    pub is_removed: bool,
}

/// One block of changed lines in a diff.
struct Hunk {
    old_path: Option<String>,
    first_line: u32,
    removed: Vec<String>,
    added: Vec<String>,
    now: Place,
}

/// Compares one version with many others, and says for each which lines are gone.
pub fn find_gone_lines(
    git_folder: &Path,
    old_tree: &str,
    new_trees: &[&str],
) -> Result<Vec<GoneLines>, String> {
    let output = compare(git_folder, old_tree, new_trees)?;
    let output = String::from_utf8_lossy(&output);
    let comparisons = read_comparisons(&output, old_tree).ok_or("Can't read git diff-tree.")?;
    if comparisons.len() != new_trees.len() {
        return Err("git diff-tree left out a branch.".to_string());
    }
    Ok(comparisons.iter().map(|hunks| gone_in(hunks)).collect())
}

/// Runs one git process for all versions. The output has a limit, so it can't fill the memory.
fn compare(git_folder: &Path, old_tree: &str, new_trees: &[&str]) -> Result<Vec<u8>, String> {
    let failed = |error| format!("Can't compare the branches: {error}");
    let mut git = command_without_attributes(git_folder)?
        .args(["-c", "core.quotePath=false", "diff-tree", "--stdin", "-r"])
        .args(["-p", "--unified=0", "--inter-hunk-context=0"])
        .args(["--find-renames", "--no-relative", "--submodule=short"])
        .args(["--no-ext-diff", "--no-textconv", "--no-color"])
        .args(["--src-prefix=a/", "--dst-prefix=b/"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(failed)?;
    let mut questions = git.stdin.take().ok_or("Can't write to git.")?;
    for new_tree in new_trees {
        writeln!(questions, "{old_tree} {new_tree}").map_err(failed)?;
    }
    drop(questions);
    let mut output = Vec::new();
    let answers = git.stdout.take().ok_or("Can't read from git.")?;
    answers
        .take(LARGEST_COMPARISON)
        .read_to_end(&mut output)
        .map_err(failed)?;
    if output.len() as u64 == LARGEST_COMPARISON {
        let _ = git.kill();
        let _ = git.wait();
        return Err("There are too many changes to compare the branches.".to_string());
    }
    if !git.wait().map_err(failed)?.success() {
        return Err("git can't compare the branches.".to_string());
    }
    Ok(output)
}

/// Reads the output of git into one list of blocks for each version.
fn read_comparisons(output: &str, old_tree: &str) -> Option<Vec<Vec<Hunk>>> {
    let mut comparisons = Vec::new();
    let (mut old_path, mut new_path) = (None, None);
    let mut lines = output.split('\n');
    while let Some(line) = lines.next() {
        if line.starts_with(old_tree) {
            comparisons.push(Vec::new());
        } else if let Some(path) = line.strip_prefix("--- ") {
            old_path = read_path(path, "a/");
        } else if let Some(path) = line.strip_prefix("+++ ") {
            new_path = read_path(path, "b/");
        } else if let Some(ranges) = line.strip_prefix("@@ -") {
            let (old, rest) = ranges.split_once(" +")?;
            let (new, _) = rest.split_once(" @@")?;
            let (first_line, removed) = read_range(old)?;
            let (new_line, added) = read_range(new)?;
            let mut texts = lines
                .by_ref()
                .filter(|line| !line.starts_with('\\'))
                .map(without_spaces);
            comparisons.last_mut()?.push(Hunk {
                old_path: old_path.clone(),
                first_line,
                removed: texts.by_ref().take(removed).collect(),
                added: texts.take(added).collect(),
                now: Place {
                    path: new_path.clone(),
                    line: new_line.max(1),
                    is_removed: added == 0,
                },
            });
        }
    }
    Some(comparisons)
}

/// The path in a header line. A missing file (`/dev/null`) has none.
fn read_path(path: &str, prefix: &str) -> Option<String> {
    let path = path.strip_suffix('\t').unwrap_or(path);
    path.strip_prefix(prefix).map(str::to_string)
}

/// Reads `12,3` as line 12 and 3 lines. A single `12` is one line.
fn read_range(range: &str) -> Option<(u32, usize)> {
    let (start, count) = range.split_once(',').unwrap_or((range, "1"));
    Some((start.parse().ok()?, count.parse().ok()?))
}

/// A line without its spaces, so code that only got another indent counts as the same.
fn without_spaces(line: &str) -> String {
    line.chars()
        .skip(1)
        .filter(|character| !character.is_whitespace())
        .collect()
}

/// A line that comes back in another place has only moved, so it isn't gone.
/// A short line like `}` says too little by itself: it is only gone between two gone lines.
fn gone_in(hunks: &[Hunk]) -> GoneLines {
    let added: HashSet<&String> = hunks.iter().flat_map(|hunk| &hunk.added).collect();
    let mut gone = GoneLines::new();
    for hunk in hunks {
        let Some(path) = &hunk.old_path else {
            continue;
        };
        let mut is_inside = false;
        let mut short_lines = Vec::new();
        for (line, text) in (hunk.first_line..).zip(&hunk.removed) {
            if text.chars().count() <= TOO_SHORT_TO_KNOW {
                short_lines.push(line);
                continue;
            }
            let is_gone = !added.contains(text);
            if is_gone {
                let between = short_lines.iter().filter(|_| is_inside);
                for line in between.chain([&line]) {
                    gone.insert((path.clone(), *line), hunk.now.clone());
                }
            }
            short_lines.clear();
            is_inside = is_gone;
        }
    }
    gone
}
