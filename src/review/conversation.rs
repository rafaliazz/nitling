//! The conversations of a branch.
//! They are put together from files that are written once, so no two processes change the same file.

use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::branches::{self, Branch};
use crate::platform::create_private_folder;
use crate::review::inbox;
use crate::review::{Comment, Kind, Place, Review};
use crate::storage::files::{self, Time};

/// Something that is stored outside a review: a message of the agent, or closing a comment.
#[derive(Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "lowercase")]
pub enum Event {
    Note {
        id: String,
        #[serde(flatten)]
        place: Place,
        text: String,
    },
    Reply {
        thread: String,
        text: String,
        done: bool,
        commit: Option<String>,
    },
    Close {
        thread: String,
    },
    Reopen {
        thread: String,
    },
    /// Closes many comments in one file. The page makes the id, to undo exactly this.
    CloseAll {
        id: String,
        threads: Vec<String>,
    },
    UndoCloseAll {
        id: String,
    },
}

/// Everything that was said about a branch. Problems are files that couldn't be read.
#[derive(Serialize, Default)]
pub struct Conversation {
    pub threads: Vec<Thread>,
    pub reviews: Vec<ReviewMoment>,
    pub problems: Vec<String>,
    #[serde(skip)]
    pub waiting_files: Vec<PathBuf>,
    #[serde(skip)]
    pub picked_up_at: Option<Time>,
}

/// A moment when the reviewer sent something about a commit.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewMoment {
    pub commit: String,
    pub at: Time,
    pub received_at: Option<Time>,
    pub looks_good: bool,
    pub waiting: bool,
}

/// One comment or note, with all messages under it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub id: String,
    pub kind: Kind,
    #[serde(flatten)]
    pub place: Place,
    pub state: State,
    pub done_by: Option<Author>,
    pub received_at: Option<Time>,
    pub messages: Vec<Message>,
    #[serde(skip)]
    is_sent_again: bool,
    #[serde(skip)]
    sendings: Vec<Sent>,
    #[serde(skip)]
    actions: Vec<(Time, Action)>,
}

/// One message in a thread. Waiting means that the agent still has to get it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    pub author: Author,
    pub text: String,
    pub at: Time,
    pub received_at: Option<Time>,
    pub commit: Option<String>,
    pub done: bool,
    #[serde(skip)]
    pub waiting: bool,
}

/// How far a comment is: sent, received by an agent, answered, or done.
#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Sent,
    Received,
    Answered,
    Done,
}

/// Who wrote a message.
#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Author {
    Reviewer,
    Agent,
}

/// When a comment was sent and received. The same comment can be sent more than once.
#[derive(Clone, Copy)]
struct Sent {
    at: Time,
    received_at: Option<Time>,
    waiting: bool,
}

/// What happened to a thread after it was sent.
#[derive(Clone, Copy)]
enum Action {
    Reply { done: bool },
    Close,
    Reopen,
}

/// A file that was read: a review from the reviewer, or an event.
enum Stored {
    Review(Review, Sent),
    Event(Event, PathBuf),
}

/// Stores an event in its own new file.
pub fn save(data_dir: &Path, branch_id: &str, event: &Event) -> Result<(), String> {
    let folder = data_dir.join("events").join(branch_id);
    let name = format!(
        "{}-{}.json",
        inbox::next_time(data_dir, branch_id),
        std::process::id()
    );
    create_private_folder(&folder)
        .and_then(|()| files::write_json(&folder.join(name), event))
        .map_err(|error| format!("Can't save this in {}: {error}", folder.display()))
}

/// The branch where a comment was made. An agent only knows the id of the comment.
pub fn find_thread(data_dir: &Path, thread_id: &str) -> Result<Branch, String> {
    for branch in branches::list(data_dir)?.into_iter().flatten() {
        if load(data_dir, &branch.id)?.thread(thread_id).is_some() {
            return Ok(branch);
        }
    }
    Err(format!("There is no comment with the id \"{thread_id}\"."))
}

/// Reads all messages of a branch, in the order they were made.
/// It looks in `sent` before `delivered`, so a file that moves in between is never missed.
pub fn load(data_dir: &Path, branch_id: &str) -> Result<Conversation, String> {
    let mut conversation = Conversation::default();
    let mut reviews = BTreeMap::new();
    for (name, waiting) in [("sent", true), ("delivered", false)] {
        for file in stored_files(data_dir, name, branch_id)? {
            let Some((times, review)) = conversation.read::<Review>(&file) else {
                continue;
            };
            let sent = Sent {
                at: times[0],
                received_at: times.get(1).copied(),
                waiting,
            };
            if waiting {
                conversation.waiting_files.push(file);
            }
            reviews.insert(sent.at, Stored::Review(review, sent));
        }
    }
    let mut stored: Vec<(Time, Stored)> = reviews.into_iter().collect();
    for file in stored_files(data_dir, "events", branch_id)? {
        if let Some((times, event)) = conversation.read(&file) {
            stored.push((times[0], Stored::Event(event, file)));
        }
    }

    stored.sort_by_key(|(at, _)| *at);
    leave_out_undone(&mut stored);
    for (at, stored) in stored {
        match stored {
            Stored::Review(review, sent) => conversation.add_review(review, sent),
            Stored::Event(event, file) => conversation.add_event(event, at, &file),
        }
    }
    for thread in &mut conversation.threads {
        thread.update_state();
        if thread.is_sent_again {
            thread.send_unanswered_again();
        }
    }
    Ok(conversation)
}

/// Closing that was undone counts as if it never happened, so every comment is as it was before.
fn leave_out_undone(stored: &mut Vec<(Time, Stored)>) {
    let mut undone = Vec::new();
    for (_, stored) in &*stored {
        if let Stored::Event(Event::UndoCloseAll { id }, _) = stored {
            undone.push(id.clone());
        }
    }
    stored.retain(|(_, stored)| {
        !matches!(stored, Stored::Event(Event::CloseAll { id, .. }, _) if undone.contains(id))
    });
}

/// The files of a branch in one of the folders.
fn stored_files(data_dir: &Path, name: &str, branch_id: &str) -> Result<Vec<PathBuf>, String> {
    let folder = data_dir.join(name).join(branch_id);
    files::json_files(&folder)
        .map_err(|error| format!("Can't look for comments in {}: {error}", folder.display()))
}

impl Conversation {
    /// Finds a comment by its id.
    pub fn thread(&self, id: &str) -> Option<&Thread> {
        self.threads.iter().find(|thread| thread.id == id)
    }

    /// Reads a file. One that can't be read is reported, so a missing message never goes unseen.
    fn read<T: DeserializeOwned>(&mut self, file: &Path) -> Option<(Vec<Time>, T)> {
        let times = files::times_in_name(file);
        let problem = match files::read_json(file) {
            Ok(value) if !times.is_empty() => return Some((times, value)),
            Ok(_) => "its name has no time".to_string(),
            Err(error) if error.kind() == io::ErrorKind::NotFound => return None,
            Err(error) => error.to_string(),
        };
        self.problems.push(format!(
            "Can't read {}, so a message may be missing here: {problem}",
            file.display()
        ));
        None
    }

    /// Adds everything the reviewer sent in one go.
    fn add_review(&mut self, review: Review, sent: Sent) {
        self.picked_up_at = self.picked_up_at.max(sent.received_at);
        if let Some(commit) = review.commit {
            self.reviews.push(ReviewMoment {
                commit,
                at: sent.at,
                received_at: sent.received_at,
                looks_good: review.looks_good,
                waiting: sent.waiting,
            });
        }
        for (index, comment) in review.comments.into_iter().enumerate() {
            self.add_comment(comment, format!("{}-{index}", sent.at), sent);
        }
    }

    /// Adds comments that are still in the browser, as if they were sent now. Nothing is stored.
    pub fn add_unsent(&mut self, comments: Vec<Comment>) {
        let sent = Sent {
            at: Time::now(),
            received_at: None,
            waiting: true,
        };
        for (index, comment) in comments.into_iter().enumerate() {
            self.add_comment(comment, format!("unsent-{index}"), sent);
        }
    }

    /// Puts a comment in its thread, or starts a new one.
    /// A comment that was sent again isn't shown twice.
    fn add_comment(&mut self, comment: Comment, id_from_file: String, sent: Sent) {
        let id = if comment.id.is_empty() {
            id_from_file
        } else {
            comment.id
        };
        let thread_id = comment.thread.unwrap_or_else(|| id.clone());
        let place = comment.place;
        let index = match self.threads.iter().position(|known| known.id == thread_id) {
            Some(index) => index,
            None => self.start_thread(thread_id, comment.kind, place),
        };
        let thread = &mut self.threads[index];
        thread.sendings.push(sent);
        thread.is_sent_again |= comment.again && sent.waiting;
        if !comment.again || thread.messages.is_empty() {
            thread.messages.push(Message {
                id,
                author: Author::Reviewer,
                text: comment.text,
                at: sent.at,
                received_at: sent.received_at,
                commit: None,
                done: false,
                waiting: sent.waiting,
            });
        }
    }

    /// Adds what the agent said, or that a comment was closed or opened again.
    fn add_event(&mut self, event: Event, at: Time, file: &Path) {
        let (thread_id, action) = match &event {
            Event::Note { id, place, .. } => {
                self.start_thread(id.clone(), Kind::Note, place.clone());
                (id, Action::Reply { done: false })
            }
            Event::Reply { thread, done, .. } => (thread, Action::Reply { done: *done }),
            Event::Close { thread } => (thread, Action::Close),
            Event::Reopen { thread } => (thread, Action::Reopen),
            Event::CloseAll { threads, .. } => {
                for thread in &mut self.threads {
                    if threads.contains(&thread.id) {
                        thread.actions.push((at, Action::Close));
                    }
                }
                return;
            }
            Event::UndoCloseAll { .. } => return,
        };
        let Some(thread) = self.threads.iter_mut().find(|known| known.id == *thread_id) else {
            self.problems.push(format!(
                "{} is about a comment that can't be found.",
                file.display()
            ));
            return;
        };

        thread.actions.push((at, action));
        let (text, commit, done) = match event {
            Event::Note { text, place, .. } => (text, Some(place.commit), false),
            Event::Reply {
                text, commit, done, ..
            } => (text, commit, done),
            _ => return,
        };
        let name = file.file_stem().unwrap_or_default().to_string_lossy();
        thread.messages.push(Message {
            id: name.to_string(),
            author: Author::Agent,
            text,
            at,
            received_at: None,
            commit,
            done,
            waiting: false,
        });
    }

    /// Starts an empty thread and says where it is in the list.
    fn start_thread(&mut self, id: String, kind: Kind, place: Place) -> usize {
        self.threads.push(Thread {
            id,
            kind,
            place,
            state: State::Sent,
            done_by: None,
            received_at: None,
            messages: Vec::new(),
            is_sent_again: false,
            sendings: Vec::new(),
            actions: Vec::new(),
        });
        self.threads.len() - 1
    }
}

impl Thread {
    /// Says if the reviewer already wrote exactly this here.
    pub fn has_text(&self, text: &str) -> bool {
        self.messages
            .iter()
            .any(|message| message.author == Author::Reviewer && message.text == text)
    }

    /// Says if a part of this thread is not received yet.
    pub fn is_waiting(&self) -> bool {
        self.sendings.iter().any(|sent| sent.waiting)
    }

    /// Sends every message again that has no answer yet.
    /// Only an answer that came after a message was received counts for that message.
    fn send_unanswered_again(&mut self) {
        let replies = self.actions.iter();
        let last_reply = replies
            .filter(|(_, action)| matches!(action, Action::Reply { .. }))
            .map(|(at, _)| *at)
            .max();
        for message in &mut self.messages {
            let read_at = message.received_at.unwrap_or(message.at);
            let is_unanswered = Some(read_at) > last_reply;
            message.waiting |= message.author == Author::Reviewer && is_unanswered;
        }
    }

    /// Works out the state. An answer only counts when the agent had read every message,
    /// or a new message that crossed the answer would look answered.
    fn update_state(&mut self) {
        if self.is_waiting() {
            self.state = State::Sent;
        } else {
            self.state = State::Received;
            self.received_at = self.sendings.iter().filter_map(|s| s.received_at).max();
        }
        let last_sent = self.sendings.iter().map(|sent| sent.at).max();
        let from_reviewer = || {
            let messages = self.messages.iter();
            messages.filter(|message| message.author == Author::Reviewer)
        };
        let is_all_read = !from_reviewer().any(|message| message.waiting);
        let last_read = from_reviewer()
            .map(|message| message.received_at.unwrap_or(message.at))
            .max();

        for (at, action) in &self.actions {
            let after_sending = Some(*at) > last_sent;
            let after_reading = is_all_read && Some(*at) >= last_read;
            match action {
                Action::Reply { done } if after_reading => {
                    self.state = State::Answered;
                    if *done {
                        self.done_by = self.done_by.or(Some(Author::Agent));
                    } else if self.done_by == Some(Author::Agent) {
                        self.done_by = None;
                    }
                }
                Action::Close if after_sending => self.done_by = Some(Author::Reviewer),
                Action::Reopen if after_sending => self.done_by = None,
                _ => {}
            }
        }
        if self.done_by.is_some() {
            self.state = State::Done;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tests::{data_dir_with_branch, receive, review_with_mixed_lines};
    use std::fs;

    #[test]
    fn a_message_that_cannot_be_shown_is_told_and_the_others_stay() {
        let (data_dir, id) = data_dir_with_branch("damaged-messages");
        inbox::save(&data_dir, &id, &review_with_mixed_lines()).unwrap();
        assert!(load(&data_dir, &id).unwrap().problems.is_empty());

        fs::write(data_dir.join("sent").join(&id).join("0001.json"), "{half").unwrap();
        let thread = "no-such-comment".to_string();
        save(&data_dir, &id, &Event::Close { thread }).unwrap();
        let conversation = load(&data_dir, &id).unwrap();
        assert_eq!(conversation.threads.len(), 1);
        assert_eq!(conversation.problems.len(), 2);
        fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn an_answer_counts_also_after_the_clock_was_set_back() {
        let (data_dir, id) = data_dir_with_branch("answer-clock");
        let tomorrow = Time(Time::now().0 + 86_400_000_000_000);
        let file = data_dir.join(format!("sent/{id}/{tomorrow}.json"));
        files::write_json(&file, &review_with_mixed_lines()).unwrap();
        assert_eq!(receive(&data_dir, &id).0, 1);

        let thread = load(&data_dir, &id).unwrap().threads.remove(0).id;
        crate::agent::reply(&data_dir, &thread, "Renamed".to_string(), false).unwrap();
        let conversation = load(&data_dir, &id).unwrap();
        assert_eq!(conversation.threads[0].state, State::Answered);
        fs::remove_dir_all(data_dir).unwrap();
    }
}
