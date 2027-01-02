//! Who waits for the comments of a branch, so the page can show it.

use std::fs::{File, TryLockError};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::review::hidden::without_hidden;
use crate::storage::files::{self, Lock, Time};

pub const NAME_TO_FILL_IN: &str = "<your work in 2 to 4 words>";
const LONGEST_NAME: usize = 60;
const LARGEST_FILE: u64 = 64 * 1024;
const SHORT_BREAK: u64 = 60_000;

/// An agent session that waits, as it is written in the `locks` folder.
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Listener {
    session: String,
    name: String,
    agent: String,
    folder: String,
    since: u64,
    until: u64,
}

/// What the page gets to see of it.
#[derive(Serialize, Default)]
pub struct ShownListener {
    key: String,
    name: String,
    agent: String,
    folder: String,
    since: u64,
}

impl Listener {
    /// The session that ran `nitling wait`. Agents say who they are in environment variables.
    pub fn from_command_line(name: Option<&str>) -> Self {
        let agent = match (variable("AI_AGENT"), variable("CLAUDECODE")) {
            (Some(agent), _) => agent.split('_').next().unwrap_or_default().to_string(),
            (None, Some(_)) => "claude-code".to_string(),
            (None, None) => String::new(),
        };
        Self::new(name, &agent)
    }

    /// The session behind an MCP connection, which says its own name.
    pub fn from_mcp(client: &Value) -> Self {
        let agent = client["title"].as_str().or(client["name"].as_str());
        Self::new(None, agent.unwrap_or_default())
    }

    /// Recognizes a session at its next wait, by the id of Claude Code or else by its name.
    /// Without both, every wait counts as a new session.
    fn new(name: Option<&str>, agent: &str) -> Self {
        let name = own_name(name);
        let agent = cleaned(&readable(agent));
        let folder = project_folder();
        let session = match variable("CLAUDE_CODE_SESSION_ID").filter(|_| is_claude(&agent)) {
            Some(session) => session,
            None if !name.is_empty() => format!("{name} in {folder}"),
            None => format!("{} {}", std::process::id(), Time::now()),
        };
        Self {
            session,
            name,
            agent,
            folder,
            ..Self::default()
        }
    }

    /// Says if this is Claude Code. It wakes up when a command in the background ends, and names its project.
    pub fn is_claude(&self) -> bool {
        is_claude(&self.agent)
    }

    /// The name of the work, if the agent gave one.
    pub fn name(&self) -> Option<&str> {
        Some(self.name.as_str()).filter(|name| !name.is_empty())
    }

    /// The same listener with another name.
    pub fn called(mut self, name: Option<&str>) -> Self {
        self.name = own_name(name);
        self
    }

    /// The same listener, for a wait that stops by itself after some time.
    pub fn for_seconds(mut self, seconds: u64) -> Self {
        self.until = Time::now().milliseconds() + seconds * 1000;
        self
    }

    /// Writes who waits next to the lock, and keeps that file locked too.
    /// Only a locked file counts, so the name of a wait that was killed never stays on the page.
    pub fn write_down(&self, data_dir: &Path, id: &str) -> io::Result<Option<Lock>> {
        let file = file_of(data_dir, id);
        let now = Time::now().milliseconds();
        let since = files::read_json::<Self>(&file)
            .ok()
            .filter(|before| before.session == self.session && before.until + SHORT_BREAK > now)
            .map_or(now, |before| before.since);
        files::write_json(
            &file,
            &Self {
                since,
                ..self.clone()
            },
        )?;
        let written = Lock(File::open(&file)?);
        match written.0.try_lock_shared() {
            Ok(()) => Ok(Some(written)),
            Err(TryLockError::WouldBlock) => Ok(None),
            Err(TryLockError::Error(error)) => Err(error),
        }
    }
}

impl ShownListener {
    /// The listener in a sentence for another agent.
    pub fn in_words(&self) -> String {
        match (self.name.as_str(), self.agent.as_str()) {
            ("", "") => "A session without a name".to_string(),
            ("", agent) => format!("{agent} in {}", self.folder),
            (name, _) => format!("\"{name}\""),
        }
    }
}

/// Who waits now, or nothing if the file isn't locked.
/// The page gets a hash of the session and not the session itself.
pub fn who_listens(data_dir: &Path, id: &str) -> Option<ShownListener> {
    let lock = Lock(File::open(file_of(data_dir, id)).ok()?);
    if !matches!(lock.0.try_lock(), Err(TryLockError::WouldBlock)) {
        return None;
    }
    let listener: Listener = serde_json::from_reader((&lock.0).take(LARGEST_FILE)).ok()?;
    let mut key = DefaultHasher::new();
    listener.session.hash(&mut key);
    Some(ShownListener {
        key: format!("{:016x}", key.finish()),
        name: cleaned(&listener.name),
        agent: cleaned(&listener.agent),
        folder: cleaned(&listener.folder),
        since: listener.since,
    })
}

/// The file with the name of the listener.
fn file_of(data_dir: &Path, id: &str) -> PathBuf {
    data_dir.join("locks").join(format!("{id}.json"))
}

/// An environment variable that isn't empty.
fn variable(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|value| !value.is_empty())
}

/// The name of the folder where the agent works.
fn project_folder() -> String {
    let folder = variable("CLAUDE_PROJECT_DIR")
        .map(PathBuf::from)
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_default();
    cleaned(&folder.file_name().unwrap_or_default().to_string_lossy())
}

/// Says if this is the name of Claude Code.
fn is_claude(agent: &str) -> bool {
    agent.to_lowercase().starts_with("claude")
}

/// Turns a name like `gemini-cli-mcp-client` into "Gemini CLI". Words that don't say which agent it is are left out.
fn readable(agent: &str) -> String {
    if agent.contains(|letter: char| letter.is_uppercase() || letter == ' ') {
        return agent.to_string();
    }
    let words: Vec<String> = agent
        .split(['-', '_'])
        .filter(|word| !["client", "mcp", "nitling", "shell", "vscode"].contains(word))
        .filter_map(|word| {
            let mut letters = word.chars();
            let first = letters.next()?;
            Some(match word {
                "cli" => "CLI".to_string(),
                _ => first.to_uppercase().chain(letters).collect(),
            })
        })
        .collect();
    match words.is_empty() {
        true => agent.to_string(),
        false => words.join(" "),
    }
}

/// No name when the agent left the example text in the command.
fn own_name(name: Option<&str>) -> String {
    match name {
        Some(NAME_TO_FILL_IN) | None => String::new(),
        Some(name) => cleaned(name),
    }
}

/// One short line without hidden characters, because this text comes from outside.
fn cleaned(text: &str) -> String {
    let visible: String = text
        .chars()
        .map(|letter| if letter.is_control() { ' ' } else { letter })
        .collect();
    let visible = without_hidden(&visible);
    let text = visible.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.chars().count() <= LONGEST_NAME {
        return text;
    }
    let start: String = text.chars().take(LONGEST_NAME - 1).collect();
    format!("{}…", start.trim_end())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::Waiter;
    use crate::agent::tests::data_dir_with_branch;
    use crate::review::inbox;
    use serde_json::json;

    fn named(session: &str, name: &str) -> Listener {
        Listener {
            session: session.to_string(),
            name: name.to_string(),
            ..Listener::default()
        }
    }

    #[test]
    fn a_killed_wait_leaves_no_name_behind() {
        let (data_dir, id) = data_dir_with_branch("ghost");
        let mut waiter = Waiter::new(&data_dir, &[&id], false, named("one", "First"));
        waiter.deliver(&mut Vec::new()).unwrap();
        assert_eq!(who_listens(&data_dir, &id).unwrap().name, "First");

        drop(waiter);
        assert!(file_of(&data_dir, &id).exists());
        assert!(!inbox::is_listening(&data_dir, &id));
        assert!(who_listens(&data_dir, &id).is_none());

        let older_wait = inbox::listen(&data_dir, &id).unwrap();
        assert!(older_wait.is_some() && inbox::is_listening(&data_dir, &id));
        assert!(who_listens(&data_dir, &id).is_none());
        std::fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn a_wait_works_when_its_name_cannot_be_written() {
        let (data_dir, id) = data_dir_with_branch("no-name");
        std::fs::create_dir_all(file_of(&data_dir, &id)).unwrap();
        let review = crate::agent::tests::review_with_mixed_lines();
        inbox::save(&data_dir, &id, &review).unwrap();

        let mut waiter = Waiter::new(&data_dir, &[&id], false, named("one", "First"));
        assert_eq!(waiter.deliver(&mut Vec::new()), Ok(1));
        assert!(inbox::is_listening(&data_dir, &id));
        assert!(who_listens(&data_dir, &id).is_none());
        drop(waiter);
        std::fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn asking_again_and_again_counts_as_one_long_wait() {
        let (data_dir, id) = data_dir_with_branch("again");
        std::fs::create_dir_all(data_dir.join("locks")).unwrap();
        let started = Time::now().milliseconds() - 300_000;
        let before = |until| Listener {
            since: started,
            until,
            ..named("one", "")
        };
        let since_after = |before: Listener, session: &str| {
            files::write_json(&file_of(&data_dir, &id), &before).unwrap();
            let _lock = named(session, "").write_down(&data_dir, &id).unwrap();
            who_listens(&data_dir, &id).unwrap().since
        };
        let just_now = Time::now().milliseconds();
        assert_eq!(since_after(before(just_now), "one"), started);
        assert!(since_after(before(just_now), "two") > started);
        assert!(since_after(before(just_now - 120_000), "one") > started);
        std::fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn names_from_outside_are_short_and_plain() {
        let agent = |client| Listener::from_mcp(&client).agent;
        assert_eq!(agent(json!({ "name": "claude-code" })), "Claude Code");
        let codex = json!({ "name": "codex-mcp-client", "title": "Codex" });
        assert_eq!(agent(codex), "Codex");
        assert_eq!(agent(json!({ "name": "Cursor" })), "Cursor");
        assert_eq!(agent(json!({ "name": "cursor-vscode" })), "Cursor");
        let grok = json!({ "name": "grok-shell-nitling" });
        assert_eq!(agent(grok), "Grok");
        assert_eq!(agent(json!({ "name": "copilot-cli" })), "Copilot CLI");
        let antigravity = json!({ "name": "antigravity-client" });
        assert_eq!(agent(antigravity), "Antigravity");
        let gemini = json!({ "name": "gemini-cli-mcp-client" });
        assert_eq!(agent(gemini), "Gemini CLI");
        assert_eq!(agent(json!({ "name": "mcp-client" })), "mcp-client");
        assert_eq!(agent(json!(["no", "name"])), "");
        assert_eq!(cleaned("a\u{1b}[31m\nb\u{202e}c  d"), "a [31m bc d");
        let not_filled_in = Listener::default().called(Some(NAME_TO_FILL_IN));
        assert_eq!(not_filled_in.name(), None);
        let long = cleaned(&"é".repeat(500));
        assert_eq!(long.chars().count(), LONGEST_NAME);
        assert_eq!(cleaned(&long), long);
    }
}
