//! The diff between two moments of a branch, like "since your last review".

use std::path::Path;

use serde::Serialize;

use crate::branches::Branch;
use crate::git::{self, ChangedFile, ExtraObjects};
use crate::review::conversation;

/// The part of the branch that the page wants to see.
pub struct Range {
    from: Option<String>,
    to: String,
    is_tip: bool,
    starts_at_review: bool,
}

/// The diff as the page gets it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RangeDiff {
    base: String,
    pub commit: String,
    pub old_commit: Option<String>,
    files: Vec<ChangedFile>,
    since: Option<Since>,
    is_review: bool,
}

/// What the start of the diff is, and why it couldn't be used if there is a problem.
#[derive(Serialize)]
pub struct Since {
    commit: String,
    replayed: bool,
    problem: Option<String>,
}

/// The changed files. Replayed means that the old version was put on the new base first.
struct Changes {
    files: Vec<ChangedFile>,
    replayed: bool,
}

/// Checks which commits the page asks for.
/// Only commits of this branch and of stored reviews are allowed.
pub fn choose(
    data_dir: &Path,
    branch: &Branch,
    from: Option<&str>,
    to: Option<&str>,
) -> Result<Range, String> {
    let tip = git::latest_commit(&branch.source.worktree, &branch.source.branch)?;
    let reviews = conversation::load(data_dir, &branch.id)?.reviews;
    for commit in from.into_iter().chain(to) {
        let is_known = is_full_hash(commit)
            && (commit == tip
                || reviews.iter().any(|review| review.commit == commit)
                || is_on_branch(branch, &tip, commit));
        if !is_known {
            return Err("This commit isn't on the branch now. Press Refresh.".to_string());
        }
    }

    let to = to.unwrap_or(&tip).to_string();
    let last_review = reviews.iter().rfind(|review| review.commit != tip);
    let starts_at_review = |from: &str| last_review.is_some_and(|review| review.commit == from);
    Ok(Range {
        from: from.map(str::to_string),
        is_tip: to == tip,
        starts_at_review: from.is_some_and(starts_at_review),
        to,
    })
}

impl Range {
    /// The commit where the part ends.
    pub fn commit(&self) -> &str {
        &self.to
    }

    /// A text that is different for every part, to remember the answer by.
    pub fn key(&self) -> String {
        let Self {
            from,
            to,
            is_tip,
            starts_at_review,
        } = self;
        format!("{from:?} {to} {is_tip} {starts_at_review}")
    }
}

impl RangeDiff {
    /// A diff with a problem isn't remembered, because the next try can work.
    pub fn is_complete(&self) -> bool {
        self.since
            .as_ref()
            .is_none_or(|since| since.problem.is_none())
    }
}

/// The diff of the chosen part, or of the whole branch when the start can't be used.
/// It only counts as a review when nothing is skipped before or after it.
pub fn read_diff(branch: &Branch, range: Range) -> Result<RangeDiff, String> {
    let worktree = &branch.source.worktree;
    let Range {
        from,
        to,
        is_tip,
        starts_at_review,
    } = range;
    let (changes, since) = match from {
        None => (None, None),
        Some(commit) => {
            let (changes, problem) = match compare(worktree, &branch.base, &commit, &to) {
                Ok(changes) => (Some(changes), None),
                Err(problem) => (None, Some(problem)),
            };
            let since = Since {
                commit,
                replayed: changes.as_ref().is_some_and(|changes| changes.replayed),
                problem,
            };
            (changes, Some(since))
        }
    };
    let is_whole_branch = changes.is_none();
    let (old_commit, files) = match (changes, &since) {
        (Some(changes), Some(since)) if !changes.replayed => {
            (Some(since.commit.clone()), changes.files)
        }
        (Some(changes), _) => (None, changes.files),
        (None, _) => {
            let (merge_base, files) = git::read_branch_diff(worktree, &branch.base, &to)?;
            (Some(merge_base), files)
        }
    };
    Ok(RangeDiff {
        base: branch.base.clone(),
        commit: to,
        old_commit,
        files,
        since,
        is_review: is_tip && (is_whole_branch || starts_at_review),
    })
}

/// Only a full hash is accepted, so the text can't be an option of git.
fn is_full_hash(commit: &str) -> bool {
    matches!(commit.len(), 40 | 64) && commit.bytes().all(|c| c.is_ascii_hexdigit())
}

/// Says if a commit belongs to the branch and not to its base.
fn is_on_branch(branch: &Branch, tip: &str, commit: &str) -> bool {
    let is_in = |reference: &str| {
        let arguments = [
            "merge-base",
            "--is-ancestor",
            "--end-of-options",
            commit,
            reference,
        ];
        git::git_line(&branch.source.worktree, &arguments).is_ok()
    };
    is_in(tip) && !is_in(&branch.base)
}

/// After a rebase, the old version is first put on the new base.
/// Otherwise changes from the base would look like changes from the agent.
fn compare(worktree: &Path, base: &str, from: &str, to: &str) -> Result<Changes, String> {
    git::resolve_commit(worktree, from).map_err(|_| "That version is gone from the repo.")?;
    let old_base = where_it_started(worktree, base, from)?;
    let new_base = where_it_started(worktree, base, to)?;
    if old_base == new_base {
        return Ok(Changes {
            files: git::read_changed_files(worktree, from, to, None)?,
            replayed: false,
        });
    }

    let objects = ExtraObjects::new(worktree)?;
    let old_base = format!("--merge-base={old_base}");
    let arguments = ["merge-tree", "--write-tree", &old_base, &new_base, from];
    let replayed = git::git_with(worktree, Some(&objects), &arguments)
        .map_err(|_| "That version doesn't fit on the new base.")?;
    let replayed = String::from_utf8_lossy(&replayed);
    let replayed = replayed.lines().next().unwrap_or_default();
    Ok(Changes {
        files: git::read_changed_files(worktree, replayed, to, Some(&objects))?,
        replayed: true,
    })
}

/// The commit where the branch left its base, also after the base was rewritten.
fn where_it_started(worktree: &Path, base: &str, commit: &str) -> Result<String, String> {
    let arguments = [
        "merge-base",
        "--fork-point",
        "--end-of-options",
        base,
        commit,
    ];
    git::git_line(worktree, &arguments).or_else(|_| {
        let base = git::resolve_commit(worktree, base)?;
        git::git_line(worktree, &["merge-base", &base, commit])
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tests::empty_data_dir;
    use crate::git::CheckedOut;
    use crate::review::Review;
    use crate::review::inbox;
    use std::fs;
    use std::path::PathBuf;
    use std::process::Command;

    fn git(repo: &Path, arguments: &[&str]) -> String {
        let output = Command::new("git")
            .current_dir(repo)
            .args(["-c", "user.name=Test", "-c", "user.email=test@localhost"])
            .args(["-c", "core.autocrlf=false", "-c", "commit.gpgsign=false"])
            .args(arguments)
            .output()
            .unwrap();
        assert!(output.status.success(), "{arguments:?}: {output:?}");
        String::from_utf8(output.stdout).unwrap().trim().to_string()
    }

    fn new_repo(test_name: &str) -> (PathBuf, Branch) {
        let repo = empty_data_dir(test_name);
        fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "-q", "-b", "main"]);
        let branch = Branch {
            id: "feat".to_string(),
            title: "Feat".to_string(),
            base: "main".to_string(),
            added_at: 0,
            source: CheckedOut {
                repo: "repo".to_string(),
                git_folder: repo.join(".git"),
                worktree: repo.clone(),
                branch: "feat".to_string(),
            },
        };
        (repo, branch)
    }

    fn commit(repo: &Path, files: &[(&str, &str)]) -> String {
        for (name, text) in files {
            fs::write(repo.join(name), text).unwrap();
        }
        git(repo, &["add", "."]);
        git(repo, &["commit", "-q", "-m", "change"]);
        git(repo, &["rev-parse", "HEAD"])
    }

    #[test]
    fn after_a_rebase_only_the_change_of_the_agent_shows() {
        let (repo, branch) = new_repo("rebase");
        let lines = |first: &str, last: &str| format!("{first}\n2\n3\n4\n5\n6\n7\n8\n{last}\n");
        commit(&repo, &[("a.txt", &lines("1", "9")), ("b.txt", "b\n")]);
        git(&repo, &["switch", "-q", "-c", "feat"]);
        let reviewed = commit(&repo, &[("a.txt", &lines("1", "agent"))]);
        git(&repo, &["switch", "-q", "main"]);
        commit(
            &repo,
            &[("a.txt", &lines("base", "9")), ("b.txt", "base\n")],
        );
        git(&repo, &["switch", "-q", "feat"]);
        git(&repo, &["rebase", "-q", "main"]);
        commit(&repo, &[("a.txt", &lines("base", "agent fixed"))]);
        let tip = git(&repo, &["rev-parse", "HEAD"]);
        let objects_before = git(&repo, &["count-objects", "-v"]);
        let check = || {
            let range = Range {
                from: Some(reviewed.clone()),
                to: tip.clone(),
                is_tip: true,
                starts_at_review: true,
            };
            let diff = read_diff(&branch, range).unwrap();

            assert_eq!(diff.old_commit, None);
            let since = diff.since.unwrap();
            assert_eq!((since.replayed, since.problem), (true, None));
            assert_eq!(diff.files.len(), 1);
            let file = &diff.files[0];
            assert_eq!(file.old_text, Some(lines("base", "agent")));
            assert_eq!(file.new_text, Some(lines("base", "agent fixed")));
            assert_eq!(git(&repo, &["count-objects", "-v"]), objects_before);
        };

        check();
        git(&repo, &["config", "merge.text.driver", "true"]);
        git(&repo, &["config", "merge.default", "text"]);
        check();
        fs::create_dir_all(repo.join(".git/info")).unwrap();
        fs::write(repo.join(".git/info/attributes"), "* merge=own\n").unwrap();
        git(&repo, &["config", "merge.own.driver", "true"]);
        check();
        fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn nothing_in_the_repo_settings_hides_a_change() {
        let (repo, _) = new_repo("settings");
        let set_submodule = |commit: &str| {
            let entry = format!("160000,{},dep", commit.repeat(40));
            git(&repo, &["update-index", "--add", "--cacheinfo", &entry]);
            git(&repo, &["commit", "-q", "-m", "submodule"]);
        };
        let modules = "[submodule \"dep\"]\n\tpath = dep\n\turl = x\n\tignore = all\n";
        commit(&repo, &[("a.txt", "old\n"), (".gitmodules", modules)]);
        set_submodule("1");
        git(&repo, &["switch", "-q", "-c", "feat"]);
        fs::write(repo.join("a.txt"), "new\n").unwrap();
        git(&repo, &["add", "a.txt"]);
        set_submodule("2");
        let tip = git(&repo, &["rev-parse", "HEAD"]);

        git(&repo, &["replace", "HEAD:a.txt", "main:a.txt"]);
        git(&repo, &["config", "diff.ignoreSubmodules", "all"]);
        git(&repo, &["config", "diff.orderFile", "no-such-file"]);
        let main = git(&repo, &["rev-parse", "main"]);
        fs::create_dir_all(repo.join(".git/info")).unwrap();
        fs::write(repo.join(".git/info/grafts"), format!("{main} {tip}\n")).unwrap();

        let (_, files) = git::read_branch_diff(&repo, "main", &tip).unwrap();
        let paths: Vec<&str> = files.iter().map(|file| file.path.as_str()).collect();
        assert_eq!(paths, ["a.txt", "dep"]);
        assert_eq!(files[0].new_text.as_deref(), Some("new\n"));
        let problem = git::git(&repo, &["log", "HEAD", "no-such-branch"]).unwrap_err();
        assert!(!problem.contains("hint:"), "{problem}");
        fs::remove_dir_all(repo).unwrap();
    }

    fn repo_with_a_lost_review(test_name: &str) -> (PathBuf, PathBuf, Branch, [String; 5]) {
        let (repo, branch) = new_repo(test_name);
        let base = commit(&repo, &[("a.txt", "a")]);
        git(&repo, &["switch", "-q", "-c", "feat"]);
        let lost = commit(&repo, &[("b.txt", "before the rebase")]);
        git(&repo, &["reset", "-q", "--hard", "main"]);
        let one = commit(&repo, &[("b.txt", "one")]);
        let two = commit(&repo, &[("b.txt", "two")]);
        let tip = commit(&repo, &[("b.txt", "three")]);
        let data_dir = repo.join("data");
        fs::create_dir_all(data_dir.join("sent/feat")).unwrap();
        (data_dir, repo, branch, [base, lost, one, two, tip])
    }

    fn save_review(data_dir: &Path, commit: &str) {
        let review = Review {
            branch: "feat".to_string(),
            base: "main".to_string(),
            commit: Some(commit.to_string()),
            looks_good: false,
            comments: Vec::new(),
        };
        inbox::save(data_dir, "feat", &review).unwrap();
    }

    #[test]
    fn only_commits_of_the_branch_and_stored_reviews_are_accepted() {
        let (data_dir, repo, branch, [base, lost, one, _, tip]) =
            repo_with_a_lost_review("accepted");
        let accepts = |commit: &str| {
            let as_from = choose(&data_dir, &branch, Some(commit), None).is_ok();
            let as_to = choose(&data_dir, &branch, None, Some(commit)).is_ok();
            assert_eq!(as_from, as_to, "{commit}");
            as_from
        };
        assert!(accepts(&one));
        assert!(accepts(&tip));
        for refused in [&base, &lost, &one[..12], "feat", "--output=x", ""] {
            assert!(!accepts(refused), "{refused}");
        }
        save_review(&data_dir, &lost);
        assert!(accepts(&lost));
        fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn the_whole_branch_is_a_review_when_the_start_does_not_fit() {
        let (repo, branch) = new_repo("merge");
        commit(&repo, &[("a.txt", "base")]);
        git(&repo, &["switch", "-q", "-c", "feat"]);
        let first = commit(&repo, &[("a.txt", "first")]);
        git(&repo, &["switch", "-q", "main"]);
        commit(&repo, &[("a.txt", "main")]);
        git(&repo, &["switch", "-q", "feat"]);
        git(&repo, &["merge", "-q", "-s", "ours", "main"]);
        let merge = git(&repo, &["rev-parse", "HEAD"]);
        let tip = commit(&repo, &[("a.txt", "tip")]);

        let data_dir = repo.join("data");
        fs::create_dir_all(data_dir.join("sent/feat")).unwrap();
        let read = |to: &str| {
            let range = choose(&data_dir, &branch, Some(&first), Some(to)).unwrap();
            read_diff(&branch, range).unwrap()
        };
        assert!(read(&tip).since.unwrap().problem.is_some());
        assert!(read(&tip).is_review);
        assert!(!read(&merge).is_review);
        fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn a_limited_range_is_not_a_review() {
        let (data_dir, repo, branch, [_, lost, one, two, tip]) = repo_with_a_lost_review("limited");
        let is_review = |from: Option<&str>, to: &str| {
            let range = choose(&data_dir, &branch, from, Some(to)).unwrap();
            read_diff(&branch, range).unwrap().is_review
        };
        assert!(is_review(None, &tip));
        assert!(!is_review(None, &two));
        assert!(!is_review(Some(&one), &tip));

        save_review(&data_dir, &lost);
        assert!(is_review(Some(&lost), &tip));
        save_review(&data_dir, &one);
        assert!(is_review(Some(&one), &tip));
        assert!(!is_review(Some(&one), &two));
        assert!(!is_review(Some(&lost), &tip));
        fs::remove_dir_all(repo).unwrap();
    }
}
