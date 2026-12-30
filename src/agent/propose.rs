//! Puts a branch on the page, and fills in what the agent didn't say.

use std::path::Path;

use crate::branches::{self, Branch};
use crate::git;

/// The branch as it was stored, and why it is compared with this base.
pub struct Proposal {
    pub branch: Branch,
    pub base_reason: &'static str,
}

/// Without a base or title it uses the ones from before, or else finds good ones.
pub fn put_on_page(
    data_dir: &Path,
    worktree: &Path,
    base: Option<&str>,
    title: Option<&str>,
) -> Result<Proposal, String> {
    let source = git::read_checked_out(worktree)?;
    let (before, others): (Vec<Branch>, Vec<Branch>) = branches::list(data_dir)?
        .into_iter()
        .flatten()
        .filter(|branch| branch.source.git_folder == source.git_folder)
        .partition(|branch| branch.source.branch == source.branch);
    let before = before.first();
    let base_before = before
        .map(|branch| branch.base.as_str())
        .filter(|base| git::resolve_commit(&source.worktree, base).is_ok());

    let (base, base_reason) = match (base, base_before) {
        (Some(base), _) => (base.to_string(), "as you asked"),
        (None, Some(base)) => (base.to_string(), "the same as before"),
        (None, None) => {
            let others: Vec<String> = others
                .into_iter()
                .map(|branch| branch.source.branch)
                .collect();
            git::closest_base(&source.worktree, &source.branch, &others)?
        }
    };
    git::resolve_commit(&source.worktree, &base)?;
    let title = match (title, before) {
        (Some(title), _) => title.to_string(),
        (None, Some(branch)) => branch.title.clone(),
        (None, None) => git::last_subject(&source.worktree, &source.branch)?,
    };

    let branch = branches::add(data_dir, source, &base, &title)?;
    Ok(Proposal {
        branch,
        base_reason,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tests::empty_data_dir;
    use std::fs;

    fn run(folder: &Path, arguments: &[&str]) -> String {
        let own = ["-c", "user.name=Test", "-c", "user.email=test@localhost"];
        let own = [&own[..], &["-c", "commit.gpgsign=false"], arguments].concat();
        git::git_line(folder, &own).unwrap()
    }

    fn commit(folder: &Path, subject: &str) {
        run(folder, &["commit", "-q", "--allow-empty", "-m", subject]);
    }

    #[test]
    fn a_branch_is_compared_with_what_it_is_built_on_unless_you_chose_something_else() {
        let data_dir = empty_data_dir("closest-base");
        let repo = data_dir.join("app");
        fs::create_dir_all(&repo).unwrap();
        let put = |base, title| {
            let branch = put_on_page(&data_dir, &repo, base, title)?.branch;
            Ok::<_, String>((branch.base, branch.title))
        };
        let is = |base: &str, title: &str| Ok((base.to_string(), title.to_string()));

        run(&repo, &["init", "-q", "-b", "main"]);
        commit(&repo, "Start");
        run(&repo, &["switch", "-q", "-c", "low"]);
        assert!(put(None, None).is_err());
        commit(&repo, "Low");
        assert_eq!(put(None, None), is("main", "Low"));
        run(&repo, &["switch", "-q", "-c", "high"]);
        commit(&repo, "High");
        assert_eq!(put(None, None), is("low", "High"));

        assert_eq!(put(Some("main"), Some("Mine")), is("main", "Mine"));
        commit(&repo, "More");
        assert_eq!(put(None, None), is("main", "Mine"));
        assert!(put(Some("no-such-branch"), None).is_err());
        run(&repo, &["switch", "-q", "--detach"]);
        assert!(put(None, None).is_err());
        fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn a_branch_can_still_be_read_when_its_worktree_is_gone() {
        let data_dir = empty_data_dir("gone-worktree");
        let (repo, worktree) = (data_dir.join("app"), data_dir.join("elsewhere"));
        fs::create_dir_all(&repo).unwrap();
        run(&repo, &["init", "-q", "-b", "main"]);
        commit(&repo, "Start");
        run(
            &repo,
            &["worktree", "add", "-q", "-b", "feat", "../elsewhere"],
        );
        commit(&worktree, "Change");
        let put = |base| {
            put_on_page(&data_dir, &worktree, Some(base), None)
                .unwrap()
                .branch
        };
        let read = |id: &str| {
            let source = branches::get(&data_dir, id).unwrap().source;
            git::latest_commit(&source.worktree, &source.branch).ok()
        };

        let id = put("main").id;
        assert_eq!(id, "app-feat");
        let tip = read(&id);
        assert!(tip.is_some());
        let aside = data_dir.join("aside");
        fs::rename(&worktree, &aside).unwrap();
        assert_eq!(read(&id), tip);

        fs::rename(&aside, &worktree).unwrap();
        put("HEAD~1");
        fs::remove_dir_all(&worktree).unwrap();
        assert_eq!(read(&id), None);
        fs::remove_dir_all(data_dir).unwrap();
    }
}
