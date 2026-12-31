//! What the reviewer can do on the page: send, answer, close, and say "Looks good".

use std::path::Path;

use serde::Deserialize;
use serde_json::{Value, json};

use crate::branches::Branch;
use crate::review::conversation::{self, Author, Conversation, Event, State, Thread};
use crate::review::inbox;
use crate::review::{Comment, Kind, Review};

const MOST_LINES_AROUND: usize = 3;

/// Why something isn't done. The page shows the text.
#[derive(Debug)]
pub enum Refusal {
    Invalid(String),
    NotFound(String),
    NotNow(String),
    Failed(String),
}

impl From<String> for Refusal {
    /// A plain error text means that something failed on our side.
    fn from(problem: String) -> Self {
        Self::Failed(problem)
    }
}

/// The comments as the page sends them.
#[derive(Deserialize)]
struct SentComments {
    #[serde(default)]
    commit: Option<String>,
    comments: Vec<Comment>,
}

/// A new message under a comment.
#[derive(Deserialize)]
struct Answer {
    #[serde(default)]
    id: String,
    text: String,
}

/// Closing many comments at once. The id is there to undo it.
#[derive(Deserialize)]
struct Closing {
    id: String,
    #[serde(default)]
    threads: Vec<String>,
}

/// "Looks good", for one commit.
#[derive(Deserialize)]
struct Verdict {
    commit: String,
}

/// Stores new comments. The page can send them twice when it didn't hear back,
/// so a comment that is already there is skipped. With another text it becomes a new message.
pub fn send(data_dir: &Path, branch: &Branch, body: &[u8]) -> Result<(), Refusal> {
    let body: Value = parse(body)?;
    let body = if body.is_array() {
        json!({ "comments": body })
    } else {
        body
    };
    let sent: SentComments = serde_json::from_value(body).map_err(unreadable)?;
    if sent.comments.is_empty() {
        return Err(Refusal::Invalid("There are no comments to send.".into()));
    }
    if let Some(commit) = &sent.commit {
        check_commit(commit)?;
    }

    let new = only_new(&load(data_dir, branch)?, sent.comments)?;
    if new.is_empty() {
        return Ok(());
    }
    save(data_dir, branch, sent.commit, false, new)
}

/// The conversation together with comments that aren't sent yet. Nothing is stored.
pub fn with_unsent(data_dir: &Path, branch: &Branch, body: &[u8]) -> Result<Conversation, Refusal> {
    let SentComments { comments, .. } = parse(body)?;
    let mut conversation = load(data_dir, branch)?;
    let new = only_new(&conversation, comments)?;
    conversation.add_unsent(new);
    Ok(conversation)
}

/// Checks what the page sent, and leaves out the comments that are stored already.
fn only_new(conversation: &Conversation, sent: Vec<Comment>) -> Result<Vec<Comment>, Refusal> {
    let mut new: Vec<Comment> = Vec::new();
    for mut comment in sent {
        check(&comment)?;
        comment.thread = None;
        comment.again = false;
        if !comment.id.is_empty() {
            let stored = conversation.thread(&comment.id);
            let is_same = |other: &Comment| {
                (other.id == comment.id || other.thread.as_ref() == Some(&comment.id))
                    && other.text == comment.text
            };
            if stored.is_some_and(|thread| thread.has_text(&comment.text))
                || new.iter().any(is_same)
            {
                continue;
            }
            if stored.is_some() || new.iter().any(|other| other.id == comment.id) {
                comment.thread = Some(std::mem::take(&mut comment.id));
            }
        }
        new.push(comment);
    }
    Ok(new)
}

/// Stores a "Looks good", but not twice when the last one still waits.
pub fn looks_good(data_dir: &Path, branch: &Branch, body: &[u8]) -> Result<(), Refusal> {
    let Verdict { commit } = parse(body)?;
    check_commit(&commit)?;
    let conversation = load(data_dir, branch)?;
    let last_message = conversation
        .threads
        .iter()
        .flat_map(|thread| &thread.messages)
        .filter(|message| message.author == Author::Reviewer)
        .map(|message| message.at)
        .max();
    let is_waiting = conversation.reviews.last().is_some_and(|last| {
        last.looks_good && last.waiting && last.commit == commit && Some(last.at) > last_message
    });
    if is_waiting {
        return Ok(());
    }
    save(data_dir, branch, Some(commit), true, Vec::new())
}

/// Does what a button under a comment asks.
pub fn act(
    data_dir: &Path,
    branch: &Branch,
    thread_id: &str,
    action: &str,
    body: &[u8],
) -> Result<(), Refusal> {
    let conversation = load(data_dir, branch)?;
    let thread = conversation
        .thread(thread_id)
        .ok_or(Refusal::NotFound("There is no such comment.".into()))?;
    let thread_id = thread.id.clone();
    match action {
        "reply" => reply(data_dir, branch, thread, parse(body)?),
        "resend" => resend(data_dir, branch, thread),
        "close" => save_event(data_dir, branch, Event::Close { thread: thread_id }),
        "reopen" => save_event(data_dir, branch, Event::Reopen { thread: thread_id }),
        _ => Err(Refusal::NotFound("Not found.".into())),
    }
}

/// Closes these comments. The page names them, so one that came in meanwhile stays open.
pub fn close_all(data_dir: &Path, branch: &Branch, body: &[u8]) -> Result<(), Refusal> {
    let Closing { id, threads } = parse(body)?;
    check_id(&id)?;
    let conversation = load(data_dir, branch)?;
    if threads.is_empty() || threads.iter().any(|id| conversation.thread(id).is_none()) {
        return Err(Refusal::NotFound("There is no such comment.".into()));
    }
    save_event(data_dir, branch, Event::CloseAll { id, threads })
}

/// Undoes one `close_all`.
pub fn undo_close_all(data_dir: &Path, branch: &Branch, body: &[u8]) -> Result<(), Refusal> {
    let Closing { id, .. } = parse(body)?;
    check_id(&id)?;
    save_event(data_dir, branch, Event::UndoCloseAll { id })
}

/// Stores a message under a comment. The same message a second time is skipped.
fn reply(
    data_dir: &Path,
    branch: &Branch,
    thread: &Thread,
    mut answer: Answer,
) -> Result<(), Refusal> {
    check_id(&answer.id)?;
    check_text(&answer.text)?;
    if !answer.id.is_empty()
        && let Some(message) = thread.messages.iter().find(|known| known.id == answer.id)
    {
        if message.text == answer.text {
            return Ok(());
        }
        answer.id.clear();
    }
    let comment = in_thread(thread, answer.id, answer.text, false);
    save(data_dir, branch, None, false, vec![comment])
}

/// Sends a comment again, when an agent got it and never answered.
fn resend(data_dir: &Path, branch: &Branch, thread: &Thread) -> Result<(), Refusal> {
    match thread.state {
        State::Sent => Ok(()),
        State::Received => {
            let text = thread
                .messages
                .iter()
                .rfind(|message| message.author == Author::Reviewer)
                .map_or(String::new(), |last| last.text.clone());
            let comment = in_thread(thread, String::new(), text, true);
            save(data_dir, branch, None, false, vec![comment])
        }
        State::Answered | State::Done => Err(Refusal::NotNow(
            "This comment was answered or closed, so there is nothing to send again.".into(),
        )),
    }
}

/// A new message on the same place as the thread.
fn in_thread(thread: &Thread, id: String, text: String, again: bool) -> Comment {
    Comment {
        id,
        thread: Some(thread.id.clone()),
        again,
        kind: thread.kind,
        place: thread.place.clone(),
        text,
    }
}

/// Puts it in the inbox of the agent.
fn save(
    data_dir: &Path,
    branch: &Branch,
    commit: Option<String>,
    looks_good: bool,
    comments: Vec<Comment>,
) -> Result<(), Refusal> {
    let review = Review {
        branch: branch.source.branch.clone(),
        base: branch.base.clone(),
        commit,
        looks_good,
        comments,
    };
    inbox::save(data_dir, &branch.id, &review)
        .map_err(|error| Refusal::Failed(format!("Can't save this: {error}")))
}

/// Stores that a comment was closed or opened again.
fn save_event(data_dir: &Path, branch: &Branch, event: Event) -> Result<(), Refusal> {
    conversation::save(data_dir, &branch.id, &event).map_err(Refusal::Failed)
}

/// The conversation so far.
fn load(data_dir: &Path, branch: &Branch) -> Result<Conversation, Refusal> {
    conversation::load(data_dir, &branch.id).map_err(Refusal::Failed)
}

/// Reads what the page sent.
fn parse<T: for<'a> Deserialize<'a>>(body: &[u8]) -> Result<T, Refusal> {
    serde_json::from_slice(body).map_err(unreadable)
}

/// The answer when that can't be read.
fn unreadable(error: serde_json::Error) -> Refusal {
    Refusal::Invalid(format!("Can't read what the page sent: {error}"))
}

/// Refuses a comment that the page itself would never send.
fn check(comment: &Comment) -> Result<(), Refusal> {
    check_id(&comment.id)?;
    check_text(&comment.text)?;
    let place = &comment.place;
    let problem = if comment.kind == Kind::Note {
        "A comment is a change or a question."
    } else if place.path.is_empty() && !place.lines.is_empty() {
        "A comment on lines needs a file."
    } else if place.before.len().max(place.after.len()) > MOST_LINES_AROUND {
        "Send at most 3 lines before and after."
    } else {
        return Ok(());
    };
    Err(Refusal::Invalid(problem.into()))
}

/// Refuses an empty text.
fn check_text(text: &str) -> Result<(), Refusal> {
    if text.trim().is_empty() {
        return Err(Refusal::Invalid("The text is empty.".into()));
    }
    Ok(())
}

/// An id is empty or a UUID, because the page makes the ids.
fn check_id(id: &str) -> Result<(), Refusal> {
    let is_uuid = id.len() == 36 && id.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-');
    if id.is_empty() || is_uuid {
        return Ok(());
    }
    Err(Refusal::Invalid("The id must be a UUID.".into()))
}

/// Only a full hash is accepted.
fn check_commit(commit: &str) -> Result<(), Refusal> {
    if matches!(commit.len(), 40 | 64) && commit.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Ok(());
    }
    Err(Refusal::Invalid("The commit must be a full hash.".into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tests::{data_dir_with_branch, receive};
    use crate::branches;
    use std::fs;

    const ID: &str = "0b5c7a52-6d0f-4b43-9a39-0d6a4f3b8c11";

    fn body(id: &str, text: &str) -> Vec<u8> {
        json!([{ "id": id, "path": "a.txt", "commit": "abc", "lines": [], "text": text }])
            .to_string()
            .into_bytes()
    }

    #[test]
    fn a_comment_sent_twice_arrives_once_but_a_changed_text_still_arrives() {
        let (data_dir, id) = data_dir_with_branch("sent-twice");
        let branch = branches::get(&data_dir, &id).unwrap();
        for _ in 0..2 {
            assert!(send(&data_dir, &branch, &body(ID, "First")).is_ok());
        }
        assert_eq!(receive(&data_dir, &id).0, 1);

        assert!(send(&data_dir, &branch, &body(ID, "First")).is_ok());
        assert_eq!(receive(&data_dir, &id).0, 0);
        for _ in 0..2 {
            assert!(send(&data_dir, &branch, &body(ID, "Changed")).is_ok());
        }
        assert_eq!(receive(&data_dir, &id).0, 1);
        assert!(send(&data_dir, &branch, &body("../../branches", "Bad id")).is_err());

        let reply = |text: &str| {
            let answer = json!({ "id": ID.replace('0', "1"), "text": text }).to_string();
            assert!(act(&data_dir, &branch, ID, "reply", answer.as_bytes()).is_ok());
        };
        reply("Follow-up");
        reply("Follow-up");
        assert_eq!(receive(&data_dir, &id).0, 1);
        reply("Follow-up");
        assert_eq!(receive(&data_dir, &id).0, 0);
        reply("Another text");
        assert_eq!(receive(&data_dir, &id).0, 1);
        fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn what_the_page_would_never_send_is_refused_and_not_stored() {
        let (data_dir, id) = data_dir_with_branch("never-sent");
        let branch = branches::get(&data_dir, &id).unwrap();
        let line = json!({ "old": null, "new": 1, "text": "code" });
        let with = |field: &str, value: Value| {
            let mut comment =
                json!({ "path": "a.txt", "commit": "abc", "lines": [], "text": "Why?" });
            comment[field] = value;
            json!({ "commit": "a".repeat(40), "comments": [comment] })
        };
        let mut no_file = with("path", json!(""));
        no_file["comments"][0]["lines"] = json!([line]);
        let mut short_commit = with("text", json!("Why?"));
        short_commit["commit"] = json!("--output=x");
        for refused in [
            json!([]),
            with("text", json!(" \n")),
            with("kind", json!("note")),
            with("before", json!([line, line, line, line])),
            no_file,
            short_commit,
        ] {
            let body = refused.to_string();
            let answer = send(&data_dir, &branch, body.as_bytes());
            assert!(matches!(answer, Err(Refusal::Invalid(_))), "{body}");
        }
        assert_eq!(receive(&data_dir, &id).0, 0);
        fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn a_comment_that_was_closed_before_it_was_read_asks_for_no_answer() {
        let (data_dir, id) = data_dir_with_branch("closed-early");
        let branch = branches::get(&data_dir, &id).unwrap();
        let other = ID.replace('0', "1");
        for (comment, text) in [(ID, "Never mind"), (&other, "Still open")] {
            assert!(send(&data_dir, &branch, &body(comment, text)).is_ok());
        }
        assert!(act(&data_dir, &branch, ID, "close", b"").is_ok());
        let (_, text) = receive(&data_dir, &id);
        assert!(text.contains("Never mind"), "{text}");
        let answers_to = |comment: &str| text.contains(&format!("reply {comment} <<"));
        assert!(answers_to(&other) && !answers_to(ID), "{text}");
        fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn closing_all_can_be_undone_and_then_every_comment_is_as_before() {
        let (data_dir, id) = data_dir_with_branch("close-all");
        let branch = branches::get(&data_dir, &id).unwrap();
        let ids = ["1", "2", "3", "4"].map(|digit| ID.replace('0', digit));
        let [received, done, closed, sent] = &ids;
        let save = |event| conversation::save(&data_dir, &id, &event).unwrap();
        let states = || {
            let threads = conversation::load(&data_dir, &id).unwrap().threads;
            let state = |thread: &Thread| (thread.state, thread.done_by);
            threads.iter().map(state).collect::<Vec<_>>()
        };
        let body_with = |threads: &[String]| {
            json!({ "id": ID, "threads": threads })
                .to_string()
                .into_bytes()
        };
        for comment in [received, done, closed] {
            assert!(send(&data_dir, &branch, &body(comment, "Why?")).is_ok());
        }
        receive(&data_dir, &id);
        save(Event::Reply {
            thread: done.clone(),
            text: "Renamed".to_string(),
            done: true,
            commit: None,
        });
        assert!(act(&data_dir, &branch, closed, "close", b"").is_ok());
        save(Event::Note {
            id: "a note".to_string(),
            place: Default::default(),
            text: "Look".to_string(),
        });
        assert!(send(&data_dir, &branch, &body(sent, "Still waits")).is_ok());

        let before = states();
        let by_agent = (State::Done, Some(Author::Agent));
        let by_reviewer = (State::Done, Some(Author::Reviewer));
        assert!(before.contains(&by_agent) && before.contains(&by_reviewer));
        let mut all = ids.to_vec();
        all.push("a note".to_string());

        let unknown = [all.clone(), vec!["unknown".to_string()]].concat();
        for refused in [&unknown[..], &[]] {
            assert!(close_all(&data_dir, &branch, &body_with(refused)).is_err());
        }
        assert_eq!(states(), before);
        assert!(close_all(&data_dir, &branch, &body_with(&all)).is_ok());
        assert_eq!(states(), [by_reviewer; 5]);
        assert!(undo_close_all(&data_dir, &branch, &body_with(&[])).is_ok());
        assert_eq!(states(), before);

        let again = json!({ "id": sent, "threads": [sent] }).to_string();
        assert!(close_all(&data_dir, &branch, again.as_bytes()).is_ok());
        let (_, text) = receive(&data_dir, &id);
        assert!(text.contains("Closed by the reviewer"), "{text}");
        fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn a_follow_up_that_crossed_an_answer_can_be_sent_again() {
        let (data_dir, id) = data_dir_with_branch("crossed");
        let branch = branches::get(&data_dir, &id).unwrap();
        let press =
            |action, body: &str| act(&data_dir, &branch, ID, action, body.as_bytes()).is_ok();
        let answer = |text: &str| {
            let event = Event::Reply {
                thread: ID.to_string(),
                text: text.to_string(),
                done: false,
                commit: None,
            };
            conversation::save(&data_dir, &id, &event).unwrap();
        };
        assert!(send(&data_dir, &branch, &body(ID, "First")).is_ok());
        receive(&data_dir, &id);
        assert!(press("reply", r#"{"text":"Follow-up"}"#));
        answer("Renamed");
        assert!(receive(&data_dir, &id).1.contains("Follow-up"));

        assert!(press("resend", ""));
        let (_, text) = receive(&data_dir, &id);
        let again = "[Reviewer]\n    First\n[You]\n    Renamed\nNew message:\n    Follow-up\n";
        assert!(text.contains(again), "{text}");

        assert!(press("resend", ""));
        answer("Done too");
        assert_eq!(receive(&data_dir, &id), (0, String::new()));
        fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn copying_gives_what_no_agent_has_yet_and_stores_nothing() {
        let (data_dir, id) = data_dir_with_branch("as-text");
        let branch = branches::get(&data_dir, &id).unwrap();
        let ids = ["1", "2", "3", "4"].map(|digit| ID.replace('0', digit));
        let copy = |comments: Value| {
            let body = json!({ "comments": comments }).to_string();
            let conversation = with_unsent(&data_dir, &branch, body.as_bytes()).unwrap();
            crate::agent::as_text(&data_dir, &branch, conversation)
        };
        assert!(send(&data_dir, &branch, &body(&ids[0], "Received")).is_ok());
        receive(&data_dir, &id);
        assert_eq!(copy(json!([])), None);

        assert!(send(&data_dir, &branch, &body(&ids[1], "Closed")).is_ok());
        assert!(act(&data_dir, &branch, &ids[1], "close", b"").is_ok());
        assert!(send(&data_dir, &branch, &body(&ids[2], "Waiting")).is_ok());
        let unsent: Value = serde_json::from_slice(&body(&ids[3], "Unsent")).unwrap();
        let text = copy(unsent).unwrap();
        let comment = |number: u8, text: &str| {
            format!(
                "\nComment {number} of 2\nChange: change the code, or say why not.\n\
                 File: a.txt\nCommit: abc\nNew message:\n    {text}\n"
            )
        };
        let end = comment(1, "Waiting") + &comment(2, "Unsent");
        assert!(text.ends_with(&end), "{text}");

        let (_, received) = receive(&data_dir, &id);
        let same = "File: a.txt\nCommit: abc\nNew message:\n    Waiting\nAnswer with:";
        assert!(
            received.contains(same) && !received.contains("Unsent"),
            "{received}"
        );
        fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn looks_good_can_be_sent_again_once_it_was_received() {
        let (data_dir, id) = data_dir_with_branch("looks-good");
        let branch = branches::get(&data_dir, &id).unwrap();
        let verdict = json!({ "commit": "b".repeat(40) }).to_string();
        let say_looks_good = || assert!(looks_good(&data_dir, &branch, verdict.as_bytes()).is_ok());
        for _ in 0..2 {
            say_looks_good();
            say_looks_good();
            let (count, text) = receive(&data_dir, &id);
            assert!(count == 1 && text.contains("Looks good"), "{count} {text}");
            assert_eq!(receive(&data_dir, &id).0, 0);
        }
        say_looks_good();
        assert!(send(&data_dir, &branch, &body(ID, "Wait")).is_ok());
        say_looks_good();
        assert_eq!(receive(&data_dir, &id).0, 3);
        fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn the_state_follows_what_happened() {
        let (data_dir, id) = data_dir_with_branch("states");
        let branch = branches::get(&data_dir, &id).unwrap();
        let old_file = data_dir
            .join("sent")
            .join(&id)
            .join("0000000000000001.json");
        let old_comment = r#"{"branch":"b","base":"main","comments":[
            {"path":"a.txt","commit":"abc","lines":[],"text":"Why?"}]}"#;
        fs::write(old_file, old_comment).unwrap();
        let thread_id = conversation::load(&data_dir, &id).unwrap().threads[0]
            .id
            .clone();

        let state = || {
            let conversation = conversation::load(&data_dir, &id).unwrap();
            let thread = conversation.thread(&thread_id).unwrap();
            (thread.state, thread.done_by)
        };
        let answer = |done| {
            let event = Event::Reply {
                thread: thread_id.clone(),
                text: "Because".to_string(),
                done,
                commit: None,
            };
            conversation::save(&data_dir, &id, &event).unwrap();
        };
        let press = |action, body: &str| {
            act(&data_dir, &branch, &thread_id, action, body.as_bytes()).is_ok()
        };

        assert_eq!(state(), (State::Sent, None));
        assert_eq!(receive(&data_dir, &id).0, 1);
        assert_eq!(state(), (State::Received, None));
        assert!(press("resend", ""));
        assert_eq!(state(), (State::Sent, None));
        assert!(receive(&data_dir, &id).1.contains("Why?"));
        assert_eq!(state(), (State::Received, None));
        assert!(press("resend", ""));
        answer(false);
        assert_eq!(state(), (State::Answered, None));
        assert_eq!(receive(&data_dir, &id), (0, String::new()));
        assert_eq!(state(), (State::Answered, None));
        assert!(!press("resend", ""));
        answer(true);
        assert_eq!(state(), (State::Done, Some(Author::Agent)));

        assert!(press("reply", r#"{"text":"Really?"}"#));
        assert_eq!(state(), (State::Sent, None));
        answer(true);
        assert_eq!(state(), (State::Sent, None));
        assert!(receive(&data_dir, &id).1.contains("[You]\n    Because\n"));
        assert_eq!(state(), (State::Received, None));
        assert!(press("close", ""));
        assert_eq!(state(), (State::Done, Some(Author::Reviewer)));
        assert!(press("reopen", ""));
        assert_eq!(state(), (State::Received, None));
        fs::remove_dir_all(data_dir).unwrap();
    }
}
