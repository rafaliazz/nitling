//! What the page shows about each branch in the list.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::list::Branch;
use super::stacks::{self, KnownAncestors};
use crate::git::{self, CheckedOut};
use crate::review::conversation::{self, Author, State};
use crate::review::inbox;
use crate::review::listener::{self, ShownListener};
use crate::storage::files::Time;

/// One branch in the list, with its newest commit and what waits for whom.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ListedBranch {
    pub id: String,
    title: String,
    repo: String,
    repo_folder: PathBuf,
    pub name: String,
    pub base: String,
    pub commit: Option<String>,
    problem: Option<String>,
    listening: bool,
    listener: Option<ShownListener>,
    picked_up_at: Option<Time>,
    waiting_for_you: usize,
    waiting_for_agent: usize,
    added_at: u64,
    pub stacked_on: Option<String>,
    pub below_moved_on: bool,
    #[serde(skip)]
    pub worktree: PathBuf,
    #[serde(skip)]
    pub git_folder: PathBuf,
}

/// The list for the page. Git is asked once for each repo, because the page asks often.
pub fn list_for_page(
    data_dir: &Path,
    known_ancestors: &KnownAncestors,
) -> Result<Vec<ListedBranch>, String> {
    let mut repos = HashMap::new();
    let mut listed: Vec<ListedBranch> = super::list(data_dir)?
        .into_iter()
        .map(|branch| match branch {
            Ok(branch) => {
                let CheckedOut {
                    git_folder,
                    worktree,
                    ..
                } = &branch.source;
                let known = repos
                    .entry(git_folder.clone())
                    .or_insert_with(|| git::latest_commits(worktree).unwrap_or_default())
                    .get(&branch.source.branch)
                    .cloned();
                listed_branch(data_dir, branch, known)
            }
            Err(unreadable) => ListedBranch {
                title: unreadable.id.clone(),
                id: unreadable.id,
                problem: Some(unreadable.problem),
                ..ListedBranch::default()
            },
        })
        .collect();
    stacks::find(&mut listed, known_ancestors);
    Ok(listed)
}

/// Counts what waits for the reviewer and for the agent.
/// A comment that the agent called done still waits for the reviewer to look at it.
fn listed_branch(data_dir: &Path, branch: Branch, known: Option<String>) -> ListedBranch {
    let Branch {
        id,
        title,
        base,
        added_at,
        source,
    } = branch;
    let latest = known.map_or_else(|| git::latest_commit(&source.worktree, &source.branch), Ok);
    let (commit, problem) = match latest {
        Ok(commit) => (Some(commit), None),
        Err(problem) => (None, Some(problem)),
    };
    let listening = inbox::is_listening(data_dir, &id);
    let mut listed = ListedBranch {
        listening,
        listener: listening
            .then(|| listener::who_listens(data_dir, &id))
            .flatten(),
        repo_folder: source.repo_folder(),
        git_folder: source.plain_git_folder(),
        title,
        repo: source.repo,
        name: source.branch,
        base,
        commit,
        problem,
        added_at,
        worktree: source.worktree,
        ..ListedBranch::default()
    };
    match conversation::load(data_dir, &id) {
        Ok(conversation) => {
            for thread in &conversation.threads {
                match (thread.state, thread.done_by) {
                    (State::Sent | State::Received, _) => listed.waiting_for_agent += 1,
                    (State::Answered, _) | (_, Some(Author::Agent)) => listed.waiting_for_you += 1,
                    (State::Done, _) => {}
                }
            }
            listed.picked_up_at = conversation.picked_up_at;
            let damaged = conversation.problems.into_iter().next();
            listed.problem = listed.problem.or(damaged);
        }
        Err(problem) => listed.problem = Some(problem),
    }
    ListedBranch { id, ..listed }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tests::{data_dir_with_branch, empty_data_dir, receive};
    use crate::review::conversation::Event;
    use serde_json::json;

    fn run(repo: &Path, arguments: &[&str]) -> String {
        let own = [
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@localhost",
            "-c",
            "commit.gpgsign=false",
        ];
        git::git_line(repo, &[&own, arguments].concat()).unwrap()
    }

    #[test]
    fn an_answer_waits_for_the_reviewer_until_they_closed_it() {
        let (data_dir, id) = data_dir_with_branch("counts");
        let comment = |id: &str| json!({ "id": id, "path": "a.txt", "commit": "abc", "lines": [], "text": "Why?" });
        let comments = ["answered", "done", "closed", "open"].map(comment);
        let review = json!({ "branch": "feat", "base": "main", "comments": comments });
        std::fs::write(
            data_dir.join(format!("sent/{id}/0001.json")),
            review.to_string(),
        )
        .unwrap();
        let counts = || {
            let listed = list_for_page(&data_dir, &KnownAncestors::default()).unwrap();
            (listed[0].waiting_for_you, listed[0].waiting_for_agent)
        };
        assert_eq!(counts(), (0, 4));

        receive(&data_dir, &id);
        let answer = |thread: &str, text: &str, done| {
            crate::agent::reply(&data_dir, thread, text.to_string(), done).is_ok()
        };
        assert!(!answer("open", " \n", false));
        assert!(answer("answered", "Because", false));
        assert!(answer("done", "", true) && answer("closed", "Because", true));
        assert_eq!(counts(), (3, 1));
        let thread = "closed".to_string();
        conversation::save(&data_dir, &id, &Event::Close { thread }).unwrap();
        assert_eq!(counts(), (2, 1));
        std::fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn every_branch_shows_its_own_latest_commit() {
        let data_dir = empty_data_dir("latest-commits");
        let repo = data_dir.join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        run(&repo, &["init", "-q", "-b", "main"]);
        run(&repo, &["commit", "-q", "--allow-empty", "-m", "start"]);
        for name in ["feat/one", "feat/two"] {
            run(&repo, &["switch", "-q", "-c", name]);
            run(&repo, &["commit", "-q", "--allow-empty", "-m", name]);
            let source = git::read_checked_out(&repo).unwrap();
            super::super::add(&data_dir, source, "main", name).unwrap();
        }
        let expected = |name: &str| Some(run(&repo, &["rev-parse", name]));

        let listed = list_for_page(&data_dir, &KnownAncestors::default()).unwrap();
        assert_eq!(listed[0].commit, expected("feat/one"));
        assert_eq!(listed[1].commit, expected("feat/two"));
        assert_ne!(listed[0].commit, listed[1].commit);

        run(&repo, &["switch", "-q", "main"]);
        run(&repo, &["branch", "-D", "feat/one"]);
        let listed = list_for_page(&data_dir, &KnownAncestors::default()).unwrap();
        assert_eq!(listed[0].commit, None);
        assert!(listed[0].problem.is_some());
        assert_eq!(listed[1].problem, None);
    }
}
