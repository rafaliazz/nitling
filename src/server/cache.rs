//! Remembers finished answers, and which branches to prepare before somebody opens them.

use std::collections::{HashMap, VecDeque};
use std::sync::{Mutex, MutexGuard};

const MOST_BYTES: usize = 64 * 1024 * 1024;

/// Finished answers, with a limit on the memory they take.
#[derive(Default)]
pub struct Cache(Mutex<Kept>);

/// The answers, with the one used longest ago first.
#[derive(Default)]
struct Kept {
    answers: VecDeque<(String, Vec<u8>)>,
    bytes: usize,
}

impl Cache {
    /// A remembered answer. It moves to the end, so it stays longer than the others.
    pub fn get(&self, key: &str) -> Option<Vec<u8>> {
        let mut kept = open(&self.0);
        let place = kept.answers.iter().position(|(known, _)| known == key)?;
        let used = kept.answers.remove(place)?;
        let answer = used.1.clone();
        kept.answers.push_back(used);
        Some(answer)
    }

    /// Remembers an answer, and forgets the oldest ones when there is no room.
    pub fn keep(&self, key: String, answer: &[u8]) {
        let mut kept = open(&self.0);
        if answer.len() > MOST_BYTES || kept.answers.iter().any(|(known, _)| *known == key) {
            return;
        }
        kept.bytes += answer.len();
        kept.answers.push_back((key, answer.to_vec()));
        while kept.bytes > MOST_BYTES {
            let Some((_, oldest)) = kept.answers.pop_front() else {
                return;
            };
            kept.bytes -= oldest.len();
        }
    }
}

/// Branches with a new commit, so that their diff is ready when you open them.
#[derive(Default)]
pub struct ToPrepare(Mutex<Branches>);

/// The commit we last saw of each branch, and the branches that wait for their turn.
#[derive(Default)]
struct Branches {
    seen: HashMap<String, String>,
    waiting: Vec<String>,
}

impl ToPrepare {
    /// Tells which commit a branch has now. Only a new commit puts it in the row.
    pub fn saw(&self, id: &str, commit: &str) {
        let mut branches = open(&self.0);
        let before = branches.seen.insert(id.to_string(), commit.to_string());
        if before.as_deref() != Some(commit) {
            branches.waiting.push(id.to_string());
        }
    }

    /// The next branch to prepare.
    pub fn take(&self) -> Option<String> {
        open(&self.0).waiting.pop()
    }
}

/// Opens the lock, also when another request crashed while it had it.
fn open<T>(shared: &Mutex<T>) -> MutexGuard<'_, T> {
    shared.lock().unwrap_or_else(|broken| broken.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_answer_used_longest_ago_makes_room() {
        let cache = Cache::default();
        let third = vec![0; MOST_BYTES / 3];
        for key in ["one", "two", "three"] {
            cache.keep(key.to_string(), &third);
        }
        assert!(cache.get("one").is_some());
        cache.keep("four".to_string(), &third);
        assert!(cache.get("two").is_none());
        assert!(cache.get("one").is_some());
        assert!(cache.get("four").is_some());
    }

    #[test]
    fn a_branch_is_prepared_once_for_every_new_commit() {
        let branches = ToPrepare::default();
        branches.saw("feat", "a");
        branches.saw("feat", "a");
        assert_eq!(branches.take().as_deref(), Some("feat"));
        branches.saw("feat", "a");
        assert_eq!(branches.take(), None);
        branches.saw("feat", "b");
        assert_eq!(branches.take().as_deref(), Some("feat"));
    }
}
