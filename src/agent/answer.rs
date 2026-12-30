//! What an agent writes back: an answer under a comment, or a note on the code.

use std::io::{self, IsTerminal, Read};
use std::path::Path;

use crate::branches;
use crate::git;
use crate::platform;
use crate::review::conversation::{self, Event};
use crate::review::{Place, QuotedLine, View};
use crate::storage::random;

const LINES_AROUND: usize = 3;

/// Stores the answer of an agent, with the commit it had at that moment.
/// An empty answer is only fine together with done.
pub fn reply(data_dir: &Path, thread_id: &str, text: String, done: bool) -> Result<(), String> {
    let branch = conversation::find_thread(data_dir, thread_id)?;
    if text.trim().is_empty() && !done {
        return Err("The answer is empty.".to_string());
    }
    let commit = git::latest_commit(&branch.source.worktree, &branch.source.branch).ok();
    let event = Event::Reply {
        thread: thread_id.to_string(),
        text,
        done,
        commit,
    };
    conversation::save(data_dir, &branch.id, &event)
}

/// Stores a note, on some lines or on the whole branch. Gives the id of the note.
pub fn note(
    data_dir: &Path,
    branch_id: &str,
    file_and_lines: Option<(&str, &str)>,
    text: String,
) -> Result<String, String> {
    let branch = branches::get(data_dir, branch_id)?;
    let worktree = &branch.source.worktree;
    let commit = git::latest_commit(worktree, &branch.source.branch)?;
    let place = match file_and_lines {
        Some((path, lines)) => {
            let path = platform::with_slashes(path);
            let text = git::read_file(worktree, &commit, &path)?;
            quoted_place(path, commit, &text, lines)?
        }
        None => Place {
            commit,
            ..Place::default()
        },
    };
    if text.trim().is_empty() {
        return Err("The note is empty.".to_string());
    }

    let id = random::hex(16)?;
    let event = Event::Note {
        id: id.clone(),
        place,
        text,
    };
    conversation::save(data_dir, &branch.id, &event)?;
    Ok(id)
}

/// The chosen lines with a few lines around them, so the place can be found again later.
fn quoted_place(path: String, commit: String, text: &str, lines: &str) -> Result<Place, String> {
    let all: Vec<QuotedLine> = (1..)
        .zip(text.lines())
        .map(|(number, text)| QuotedLine {
            old: None,
            new: Some(number),
            text: text.to_string(),
        })
        .collect();
    let (first, last) = lines.split_once('-').unwrap_or((lines, lines));
    let (first, last): (usize, usize) = match (first.parse(), last.parse()) {
        (Ok(first), Ok(last)) if 1 <= first && first <= last && last <= all.len() => (first, last),
        _ => {
            return Err(format!(
                "Can't use the lines \"{lines}\". Give a line like 12 or lines like 12-15. {path} has {} lines.",
                all.len()
            ));
        }
    };

    let start = first - 1;
    Ok(Place {
        view: View::Code,
        path,
        commit,
        before: all[start.saturating_sub(LINES_AROUND)..start].to_vec(),
        lines: all[start..last].to_vec(),
        after: all[last..all.len().min(last + LINES_AROUND)].to_vec(),
    })
}

/// Reads the text from standard input, so Bash can't change anything in it.
pub fn read_text() -> Result<String, String> {
    let mut input = io::stdin().lock();
    if input.is_terminal() {
        return Err(
            "Give the text on standard input, for example from a file with < answer.txt in Bash."
                .to_string(),
        );
    }
    let mut text = String::new();
    input
        .read_to_string(&mut text)
        .map_err(|error| format!("Can't read the text from standard input: {error}"))?;
    Ok(text.trim_end_matches(['\r', '\n']).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tests::empty_data_dir;
    use std::fs;

    #[test]
    fn a_note_is_on_the_lines_that_the_agent_named_or_nowhere() {
        let data_dir = empty_data_dir("note");
        let repo = data_dir.join("app");
        fs::create_dir_all(&repo).unwrap();
        let run = |arguments: &[&str]| {
            let own = ["-c", "user.name=Test", "-c", "user.email=test@localhost"];
            let own = [&own[..], &["-c", "commit.gpgsign=false"], arguments].concat();
            git::git_line(&repo, &own).unwrap()
        };
        run(&["init", "-q", "-b", "feat"]);
        fs::write(repo.join("a.txt"), "1\n2\n3\n4\n5\n6\n7\n8\n").unwrap();
        run(&["add", "."]);
        run(&["commit", "-q", "-m", "Eight lines"]);
        let source = git::read_checked_out(&repo).unwrap();
        let id = branches::add(&data_dir, source, "main", "Feat").unwrap().id;

        let add = |lines: &str| note(&data_dir, &id, Some(("a.txt", lines)), "Look".to_string());
        let quoted = |lines: &str| {
            let note = add(lines).unwrap();
            let conversation = conversation::load(&data_dir, &id).unwrap();
            let place = &conversation.thread(&note).unwrap().place;
            [&place.before, &place.lines, &place.after].map(|lines| {
                let texts: Vec<&str> = lines.iter().map(|line| line.text.as_str()).collect();
                texts.concat()
            })
        };
        assert_eq!(quoted("1"), ["", "1", "234"]);
        assert_eq!(quoted("4-5"), ["123", "45", "678"]);
        assert_eq!(quoted("8"), ["567", "8", ""]);
        for refused in ["0", "9", "5-4", "7-9", "1-", "one", ""] {
            assert!(add(refused).is_err(), "{refused}");
        }
        fs::remove_dir_all(data_dir).unwrap();
    }
}
