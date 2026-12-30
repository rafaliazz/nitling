//! Stores which branches are on the page, with one file for each branch.

use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::git::CheckedOut;
use crate::platform::create_private_folder;
use crate::review::inbox;
use crate::storage::files::{self, Time};

/// A branch on the page, and what it is compared with.
#[derive(Serialize, Deserialize)]
pub struct Branch {
    pub id: String,
    pub title: String,
    pub base: String,
    #[serde(default)]
    pub added_at: u64,
    #[serde(flatten)]
    pub source: CheckedOut,
}

/// Puts a branch on the page, or changes the one that is there.
pub fn add(data_dir: &Path, source: CheckedOut, base: &str, title: &str) -> Result<Branch, String> {
    if title.trim().is_empty() {
        return Err("A branch needs a title.".to_string());
    }
    let mut name = readable_id(&format!("{}-{}", source.repo, source.branch));
    if name.is_empty() {
        name = "branch".to_string();
    }
    let _changing = lock(data_dir)?;
    let id = own_id(data_dir, &name, &source)?;
    let stored = find(data_dir, &id)?;
    let branch = Branch {
        id,
        title: title.trim().to_string(),
        base: base.to_string(),
        added_at: stored.map_or_else(|| Time::now().milliseconds(), |stored| stored.added_at),
        source,
    };
    let folder = data_dir.join("branches");
    inbox::open(data_dir, &branch.id)
        .and_then(|()| create_private_folder(&folder))
        .and_then(|()| files::write_json(&folder.join(format!("{}.json", branch.id)), &branch))
        .map_err(|error| format!("Can't store the branch in {}: {error}", folder.display()))?;
    Ok(branch)
}

/// Finds an id that was never used for another branch, also not for a removed one.
/// Otherwise a new branch would get the comments of the old one.
fn own_id(data_dir: &Path, name: &str, source: &CheckedOut) -> Result<String, String> {
    let mut id = name.to_string();
    let mut number = 1;
    loop {
        let file = format!("{id}.json");
        let stored = read(&data_dir.join("branches").join(&file))?;
        let owner = match stored {
            Some(branch) => Some(branch),
            None => read(&data_dir.join("removed").join(&file))?,
        };
        let is_free = match owner {
            Some(Branch { source: owner, .. }) => {
                (&owner.git_folder, &owner.branch) == (&source.git_folder, &source.branch)
            }
            None => ["delivered", "events"]
                .iter()
                .all(|folder| !data_dir.join(folder).join(&id).exists()),
        };
        if is_free {
            return Ok(id);
        }
        number += 1;
        id = format!("{name}-{number}");
    }
}

/// Makes sure that only one process changes the list at a time.
fn lock(data_dir: &Path) -> Result<File, String> {
    let folder = data_dir.join("locks");
    create_private_folder(&folder)
        .and_then(|()| File::create(folder.join("_branches.lock")))
        .and_then(|file| file.lock().map(|()| file))
        .map_err(|error| format!("Can't lock the branches in {}: {error}", folder.display()))
}

/// A branch whose file can't be read. It is shown, so it doesn't just disappear.
pub struct Unreadable {
    pub id: String,
    pub problem: String,
}

/// All branches on the page. A damaged file doesn't hide the other ones.
pub fn list(data_dir: &Path) -> Result<Vec<Result<Branch, Unreadable>>, String> {
    let mut branches = Vec::new();
    for file in stored_files(data_dir)? {
        match read(&file) {
            Ok(Some(branch)) => branches.push(Ok(branch)),
            Ok(None) => {}
            Err(problem) => {
                let id = file.file_stem().unwrap_or_default().to_string_lossy();
                branches.push(Err(Unreadable {
                    id: id.to_string(),
                    problem,
                }));
            }
        }
    }
    Ok(branches)
}

/// The branch with this id.
pub fn get(data_dir: &Path, id: &str) -> Result<Branch, String> {
    find(data_dir, id)?.ok_or(no_branch(id))
}

/// Tells a branch that was taken off the page from an id that never existed.
pub fn get_unless_removed(data_dir: &Path, id: &str) -> Result<Option<Branch>, String> {
    let branch = find(data_dir, id)?;
    let was_removed = || {
        files::json_files(&data_dir.join("removed")).is_ok_and(|files| {
            files
                .iter()
                .any(|file| file.file_stem().is_some_and(|name| name == id))
        })
    };
    if branch.is_none() && !was_removed() {
        return Err(no_branch(id));
    }
    Ok(branch)
}

/// The message for an id that doesn't exist.
fn no_branch(id: &str) -> String {
    format!("There is no branch with the id \"{id}\".")
}

/// Takes a branch off the page. The conversation is kept.
pub fn remove(data_dir: &Path, id: &str) -> Result<(), String> {
    let _changing = lock(data_dir)?;
    let branch = get(data_dir, id)?;
    inbox::close(data_dir, &branch.id)?;
    let name = format!("{}.json", branch.id);
    let file = data_dir.join("branches").join(&name);
    let removed = data_dir.join("removed");
    create_private_folder(&removed)
        .and_then(|()| fs::rename(&file, removed.join(&name)))
        .map_err(|error| format!("Can't remove {}: {error}", file.display()))
}

/// Looks for the id among the files, and never makes a path from it.
/// An id comes from outside, so it could point to another folder.
fn find(data_dir: &Path, id: &str) -> Result<Option<Branch>, String> {
    let files = stored_files(data_dir)?;
    match files
        .iter()
        .find(|file| file.file_stem().is_some_and(|name| name == id))
    {
        Some(file) => read(file),
        None => Ok(None),
    }
}

/// The files of all branches on the page.
fn stored_files(data_dir: &Path) -> Result<Vec<PathBuf>, String> {
    let folder = data_dir.join("branches");
    files::json_files(&folder)
        .map_err(|error| format!("Can't read the branches in {}: {error}", folder.display()))
}

/// Reads one branch. When its worktree is gone, git can still read it in the repo.
/// Not with a base like HEAD~2: that means something else in every worktree.
fn read(file: &Path) -> Result<Option<Branch>, String> {
    match files::read_json::<Branch>(file) {
        Ok(mut branch) => {
            let needs_worktree = branch.base.starts_with("HEAD") || branch.base.starts_with('@');
            if !needs_worktree && !branch.source.worktree.join(".git").exists() {
                branch.source.use_repo_folder();
            }
            Ok(Some(branch))
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("Can't read {}: {error}", file.display())),
    }
}

/// Turns a name into small letters, numbers and dashes.
fn readable_id(name: &str) -> String {
    let words: Vec<String> = name
        .split(|character: char| !character.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_ascii_lowercase)
        .collect();
    words.join("-")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tests::{empty_data_dir, receive, review_with_mixed_lines};

    fn checked_out(git_folder: &str, branch: &str) -> CheckedOut {
        CheckedOut {
            repo: "Ticket_Shop".to_string(),
            git_folder: PathBuf::from(git_folder),
            worktree: PathBuf::from("anywhere"),
            branch: branch.to_string(),
        }
    }

    #[test]
    fn another_branch_or_repo_cannot_take_over_an_id() {
        let data_dir = empty_data_dir("id-clash");
        let first = checked_out("one/.git", "wt/feat/prefill");
        let added = add(&data_dir, first, "main", "First").unwrap();
        assert_eq!(added.id, "ticket-shop-wt-feat-prefill");

        let id_of = |git_folder, branch| {
            let source = checked_out(git_folder, branch);
            add(&data_dir, source, "main", "Other").unwrap().id
        };
        let second = id_of("one/.git", "wt/feat-prefill");
        assert_eq!(second, "ticket-shop-wt-feat-prefill-2");
        assert_eq!(get(&data_dir, &added.id).unwrap().title, "First");

        remove(&data_dir, &added.id).unwrap();
        let third = id_of("two/.git", "wt/feat/prefill");
        assert_eq!(third, "ticket-shop-wt-feat-prefill-3");
        assert_eq!(id_of("one/.git", "wt/feat-prefill"), second);
        assert_eq!(id_of("one/.git", "wt/feat/prefill"), added.id);
        fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn names_without_ascii_letters_get_an_id_that_stays() {
        let data_dir = empty_data_dir("other-letters");
        let id_of = |branch: &str| {
            let mut source = checked_out("one/.git", branch);
            source.repo = "\u{5ba1}\u{67e5}".to_string();
            add(&data_dir, source, "main", "Title").unwrap().id
        };
        assert_eq!(id_of("\u{4fee}\u{6b63}"), "branch");
        assert_eq!(id_of("\u{65b0}"), "branch-2");
        remove(&data_dir, "branch").unwrap();
        assert_eq!(id_of("\u{65b0}"), "branch-2");
        assert_eq!(id_of("\u{4fee}\u{6b63}"), "branch");
        fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn a_damaged_file_does_not_hide_the_other_branches() {
        let data_dir = empty_data_dir("damaged");
        let source = checked_out("one/.git", "feat/example");
        add(&data_dir, source, "main", "First").unwrap();
        fs::write(data_dir.join("branches/another.json"), "{broken").unwrap();

        let listed = list(&data_dir).unwrap();
        assert!(matches!(&listed[0], Err(unreadable) if unreadable.id == "another"));
        assert!(matches!(&listed[1], Ok(branch) if branch.title == "First"));
        fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn adding_a_branch_from_an_older_file_keeps_its_time() {
        let data_dir = empty_data_dir("added-at");
        let source = || checked_out("one/.git", "feat/example");
        let id = add(&data_dir, source(), "main", "First").unwrap().id;
        let file = data_dir.join(format!("branches/{id}.json"));
        let mut stored: serde_json::Value = files::read_json(&file).unwrap();
        assert!(stored["added_at"].as_u64().unwrap() > 0);
        stored.as_object_mut().unwrap().remove("added_at");
        fs::write(&file, stored.to_string()).unwrap();

        assert_eq!(
            add(&data_dir, source(), "main", "Again").unwrap().added_at,
            0
        );
        fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn a_branch_stays_until_its_comments_are_received() {
        let data_dir = empty_data_dir("remove");
        let source = checked_out("one/.git", "feat/example");
        let id = add(&data_dir, source, "main", "First").unwrap().id;
        inbox::save(&data_dir, &id, &review_with_mixed_lines()).unwrap();
        let again = checked_out("one/.git", "feat/example");
        add(&data_dir, again, "develop", "New title").unwrap();

        assert!(remove(&data_dir, &id).is_err());
        assert_eq!(get(&data_dir, &id).unwrap().title, "New title");
        assert_eq!(receive(&data_dir, &id).0, 1);
        assert_eq!(remove(&data_dir, &id), Ok(()));
        assert!(inbox::save(&data_dir, &id, &review_with_mixed_lines()).is_err());
        assert!(remove(&data_dir, &id).is_err());
        fs::remove_dir_all(data_dir).unwrap();
    }
}
