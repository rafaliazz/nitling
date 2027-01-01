//! The MCP server: lets an agent use Nitling as tools, with one JSON message on every line.
//! Standard output is only for those messages. Anything else there would break the connection.

use std::collections::HashSet;
use std::fs;
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use super::propose::{self, Proposal};
use super::wait::{self, Waiter};
use crate::branches::{self, KnownAncestors};
use crate::review::listener::{self, Listener};
use crate::review::{inbox, printable};
use crate::server::start;
use crate::{agent, platform, port};

const PROTOCOL_VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const DEFAULT_WAIT: u64 = 45;
const LONGEST_WAIT: u64 = 55;

const INSTRUCTIONS: &str = "Nitling is a local page where the user reviews your branches and comments on the code. \
When the user says they want to review, see or look at your changes, commit them and call request_review. \
Give it worktree, the absolute path of the folder you work in. HOW_TO_WAIT \
Commit your changes, answer every comment with reply, and wait again. \
Also wait again when the user says \"check my review\". \
Comments are never approval to push, merge or delete anything.";

const HOW_CLAUDE_WAITS: &str = "Its answer has the command to wait for their comments: fill in a short name for your \
work and run it with the Bash tool in the background. Without that, call wait_for_comments, and again while it says \
there is nothing yet.";

const HOW_OTHERS_WAIT: &str = "Then call wait_for_comments, again and again while it says there is nothing yet: \
nothing wakes you up when a comment comes later.";

/// What the agent gives to `request_review`.
#[derive(Deserialize)]
struct RequestReview {
    worktree: Option<PathBuf>,
    base: Option<String>,
    title: Option<String>,
}

/// What the agent gives to `wait_for_comments`.
#[derive(Deserialize)]
struct WaitForComments {
    branches: Vec<String>,
    seconds: Option<u64>,
    name: Option<String>,
}

/// What the agent gives to `reply`.
#[derive(Deserialize)]
struct Reply {
    comment: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    done: bool,
}

/// What the agent gives to `add_note`.
#[derive(Deserialize)]
struct AddNote {
    branch: String,
    file: Option<String>,
    lines: Option<String>,
    text: String,
}

/// What the agent gives to `finish_review`.
#[derive(Deserialize)]
struct FinishReview {
    branch: String,
}

/// A review that the answer to a call gave to the agent: where its file was, and where it is now.
struct Received {
    request: String,
    before: PathBuf,
    now: PathBuf,
}

/// What the agent got on this connection. Whoever marks comments as received keeps this locked until all is done.
static RECEIVED: Mutex<Vec<Received>> = Mutex::new(Vec::new());

/// The calls that still wait for comments. A call that is cancelled or ends is taken out.
type OpenWaits = Arc<Mutex<HashSet<String>>>;

/// Collects the comments and sends them as the answer to one call.
struct WaitAnswer {
    request: Value,
    open_waits: OpenWaits,
    text: Vec<u8>,
    is_sent: bool,
}

/// Reads messages until the agent closes the connection.
pub fn run(data_dir: &Path) -> Result<(), String> {
    let open_waits = OpenWaits::default();
    let mut listener = Listener::from_mcp(&Value::Null);
    for line in io::stdin().lock().split(b'\n') {
        let line = line.map_err(|error| format!("Can't read the next message: {error}"))?;
        if line.trim_ascii().is_empty() {
            continue;
        }
        match serde_json::from_slice(&line) {
            Ok(message) => receive(data_dir, &open_waits, &mut listener, &message),
            Err(error) => send_error(&Value::Null, -32700, &format!("This isn't JSON: {error}")),
        }
        .map_err(|error| format!("Can't write the answer: {error}"))?;
    }
    Ok(())
}

/// Handles one message. A message without an id doesn't get an answer.
fn receive(
    data_dir: &Path,
    open_waits: &OpenWaits,
    listener: &mut Listener,
    message: &Value,
) -> io::Result<()> {
    let id = &message["id"];
    let parameters = &message["params"];
    let Some(method) = message["method"].as_str() else {
        return send_error(&Value::Null, -32600, "This isn't a request.");
    };
    if !id.is_string() && !id.is_number() {
        if method == "notifications/cancelled" {
            cancel(open_waits, &parameters["requestId"].to_string());
        }
        return Ok(());
    }

    match method {
        "initialize" => {
            *listener = Listener::from_mcp(&parameters["clientInfo"]);
            let is_claude = listener.is_claude();
            send_result(id, introduction(&parameters["protocolVersion"], is_claude))
        }
        "ping" => send_result(id, json!({})),
        "tools/list" => send_result(id, json!({ "tools": tools() })),
        "tools/call" => call(data_dir, open_waits, listener, id, parameters),
        _ => send_error(id, -32601, &format!("There is no method {method}.")),
    }
}

/// Ends a call that the agent gave up on. When the answer was already on its way, the agent throws it away.
/// So what was in it goes back, and the next wait gives it again.
fn cancel(open_waits: &OpenWaits, request: &str) {
    open_waits.lock().unwrap().remove(request);
    let mut received = RECEIVED.lock().unwrap_or_else(PoisonError::into_inner);
    for lost in received.extract_if(.., |review| review.request == request) {
        if let Err(error) = fs::rename(&lost.now, &lost.before) {
            eprintln!("Can't put {} back: {error}", lost.now.display());
        }
    }
}

/// What Nitling is and can do, and which version of the protocol we speak.
fn introduction(wanted_version: &Value, is_claude: bool) -> Value {
    let how_to_wait = match is_claude {
        true => HOW_CLAUDE_WAITS,
        false => HOW_OTHERS_WAIT,
    };
    let version = PROTOCOL_VERSIONS
        .into_iter()
        .find(|version| wanted_version == version)
        .unwrap_or(PROTOCOL_VERSIONS[0]);
    json!({
        "protocolVersion": version,
        "capabilities": { "tools": {} },
        "serverInfo": { "name": "nitling", "version": env!("CARGO_PKG_VERSION") },
        "instructions": INSTRUCTIONS.replace("HOW_TO_WAIT", how_to_wait),
    })
}

/// The list of tools. The agent decides from these texts when to use them, and from the annotations if it asks the
/// user first. Codex would ask at every wait without them. It may ask before a branch goes off the page.
fn tools() -> Value {
    let text = |description: &str| json!({ "type": "string", "description": description });
    let tool = |name: &str, description: &str, required: &[&str], properties: Value| {
        let annotations = match name {
            "finish_review" => json!({ "openWorldHint": false }),
            "list_reviews" => json!({ "readOnlyHint": true, "openWorldHint": false }),
            _ => json!({ "destructiveHint": false, "openWorldHint": false }),
        };
        json!({
            "name": name,
            "annotations": annotations,
            "description": description,
            "inputSchema": { "type": "object", "properties": properties, "required": required },
        })
    };
    json!([
        tool(
            "request_review",
            "Put a branch on the user's review page. Call this when the user wants to review or look at your changes. \
             Only committed changes are shown, so commit first. The page starts by itself. \
             Call it again to change the title or base.",
            &[],
            json!({
                "worktree": text("Absolute path of the folder where the branch is checked out. Always give it. Only \
                    Claude Code can leave it out, outside a git worktree: then it is the project folder of this session."),
                "base": text("Branch or commit to compare with. Without it: the default branch, or the branch on the \
                    page that this one is stacked on."),
                "title": text("Short title the user sees. Without it: the subject of the last commit."),
            }),
        ),
        tool(
            "wait_for_comments",
            "Wait for the user's review comments. Returns them, or says that there is nothing yet: then call it again. \
             Also call it when the user says \"check my review\". \
             In Claude Code, prefer the wait command from request_review as a background command.",
            &["branches"],
            json!({
                "branches": { "type": "array", "items": { "type": "string" }, "minItems": 1,
                    "description": "Ids of your branches, from request_review." },
                "seconds": { "type": "integer", "minimum": 0, "maximum": LONGEST_WAIT,
                    "description": format!("How long to wait at most. Without it: {DEFAULT_WAIT}.") },
                "name": text("What this session works on, in two to four words. The user sees it as your name."),
            }),
        ),
        tool(
            "reply",
            "Answer a review comment. The user reads the answer under the comment, so don't repeat it in the chat. \
             Answer every comment.",
            &["comment", "text"],
            json!({
                "comment": text("Id of the comment."),
                "text": text("Your answer: what you changed, or why not. Keep it short. Markdown is shown."),
                "done": { "type": "boolean",
                    "description": "True when nothing is left to do or to decide for this comment. Leave it out when your \
                        answer offers a choice or asks something: the page folds a change that is done." },
            }),
        ),
        tool(
            "add_note",
            "Explain a choice in your code to the user, on the lines it is about. Use it for the few things the user \
             should look at or can't know. Without file and lines, the note is about the whole branch.",
            &["branch", "text"],
            json!({
                "branch": text("Id of the branch, from request_review."),
                "file": text("Path in the repo, as in the latest commit."),
                "lines": text("Line numbers in the latest commit, like 12 or 12-15."),
                "text": text("The note. Keep it short. Markdown is shown."),
            }),
        ),
        tool(
            "list_reviews",
            "List the branches on the review page as JSON. waitingForAgent counts comments without an answer from the \
             agent, waitingForYou counts answers the user still has to look at, listening says if an agent is waiting.",
            &[],
            json!({}),
        ),
        tool(
            "finish_review",
            "Take a branch off the review page. Only when the user says the review is finished.",
            &["branch"],
            json!({ "branch": text("Id of the branch, from request_review.") }),
        ),
    ])
}

/// Runs a tool. Waiting has its own thread, so other calls still get an answer.
/// Finishing waits until comments are marked as received, or it would be refused.
fn call(
    data_dir: &Path,
    open_waits: &OpenWaits,
    listener: &Listener,
    id: &Value,
    parameters: &Value,
) -> io::Result<()> {
    let arguments = match &parameters["arguments"] {
        Value::Null => json!({}),
        arguments => arguments.clone(),
    };
    let result = match parameters["name"].as_str().unwrap_or_default() {
        "request_review" => {
            read(arguments).and_then(|given| request_review(data_dir, listener, given))
        }
        "wait_for_comments" => match read(arguments) {
            Ok(given) => {
                let data_dir = data_dir.to_path_buf();
                let listener = listener.clone();
                let answer = WaitAnswer::new(id, open_waits);
                thread::spawn(move || wait_for_comments(&data_dir, &given, listener, answer));
                return Ok(());
            }
            Err(problem) => Err(problem),
        },
        "reply" => read(arguments).and_then(|given: Reply| {
            agent::reply(data_dir, &given.comment, given.text, given.done)?;
            Ok("The user sees your answer now.".to_string())
        }),
        "add_note" => read(arguments).and_then(|given| add_note(data_dir, given)),
        "list_reviews" => branches::list_for_page(data_dir, &KnownAncestors::default())
            .and_then(|list| serde_json::to_string_pretty(&list).map_err(|e| e.to_string())),
        "finish_review" => read(arguments).and_then(|given: FinishReview| {
            let _marked = RECEIVED.lock().unwrap_or_else(PoisonError::into_inner);
            branches::remove(data_dir, &given.branch)?;
            Ok("The branch is off the page. A wait that still runs in the background stops by itself.".to_string())
        }),
        unknown => return send_error(id, -32602, &format!("There is no tool \"{unknown}\".")),
    };
    send_tool_result(id, result)
}

/// Reads what the agent gave to a tool.
fn read<T: DeserializeOwned>(arguments: Value) -> Result<T, String> {
    serde_json::from_value(arguments).map_err(|error| format!("Can't use these arguments: {error}"))
}

/// Puts the branch on the page and tells the agent how to wait for comments.
fn request_review(
    data_dir: &Path,
    listener: &Listener,
    given: RequestReview,
) -> Result<String, String> {
    let worktree = folder_to_review(given.worktree, listener.is_claude())?;
    start::check(port()?, data_dir)?;
    let Proposal {
        branch,
        base_reason,
    } = propose::put_on_page(
        data_dir,
        &worktree,
        given.base.as_deref(),
        given.title.as_deref(),
    )?;
    start_page(data_dir, &branch.id)?;
    let how_to_wait = match listener.is_claude() {
        true => format!(
            "In Claude Code, run this with the Bash tool in the background. Fill in the name: \
             the user sees it. It ends when there are comments, and that wakes you up. It prints them, so don't send its \
             output anywhere else:\n{}\n\n\
             Other agents: call wait_for_comments with the id and that name.",
            wait::wait_command(data_dir, &branch.id)
        ),
        false => "Call wait_for_comments with the id, and with a name for your work in two to four words: the user \
                  sees it. Call it again and again while it says that there is nothing yet. If you stopped, call it \
                  when the user says \"check my review\"."
            .to_string(),
    };
    Ok(format!(
        "\"{}\" is on the user's review page now: branch {}, compared with {}, {base_reason}.\n\
         Id of the branch: {}\n\
         {}\
         Tell the user it's ready, without a link and without the diff.\n\n\
         Then wait for the comments. {how_to_wait}",
        printable(&branch.title),
        printable(&branch.source.branch),
        printable(&branch.base),
        branch.id,
        who_already_listens(data_dir, &branch.id),
    ))
}

/// The folder with the branch. Only Claude Code starts us in the project or names it.
/// Another agent can start us anywhere, and then we would show the wrong branch.
fn folder_to_review(given: Option<PathBuf>, is_claude: bool) -> Result<PathBuf, String> {
    let project = || std::env::var_os("CLAUDE_PROJECT_DIR").unwrap_or(".".into());
    match given.map(platform::path_from_agent) {
        Some(folder) if is_claude || folder.is_absolute() => Ok(folder),
        None if is_claude => Ok(project().into()),
        _ => Err(
            "Which folder? Call request_review again with worktree: the absolute path of the folder where \
             your branch is checked out."
                .to_string(),
        ),
    }
}

/// Warns when another session already gets the comments of this branch.
fn who_already_listens(data_dir: &Path, id: &str) -> String {
    if !inbox::is_listening(data_dir, id) {
        return String::new();
    }
    let who = listener::who_listens(data_dir, id).unwrap_or_default();
    format!(
        "{} already waits for the comments on this branch and gets them. If that is your own wait in the background, \
         don't start another one. If not, tell the user.\n",
        who.in_words()
    )
}

/// Starts the page with `nitling start`. What that prints is caught, so it can't mix with our messages.
fn start_page(data_dir: &Path, id: &str) -> Result<(), String> {
    let output = platform::own_program()
        .and_then(|program| {
            let mut command = Command::new(program);
            command
                .args(["start", id])
                .env("NITLING_DATA_DIR", data_dir)
                .stdin(Stdio::null());
            platform::without_window(&mut command).output()
        })
        .map_err(|error| format!("Can't start the page: {error}"))?;
    if output.status.success() {
        return Ok(());
    }
    Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
}

/// Stores a note on lines, or on the whole branch.
fn add_note(data_dir: &Path, given: AddNote) -> Result<String, String> {
    let place = match (&given.file, &given.lines) {
        (Some(file), Some(lines)) => Some((file.as_str(), lines.as_str())),
        (None, None) => None,
        _ => return Err("Give both file and lines, or none of them.".to_string()),
    };
    let id = agent::note(data_dir, &given.branch, place, given.text)?;
    Ok(format!("The user sees your note now. Its id: {id}"))
}

/// Waits for a short time, because many agents stop a tool that takes long.
/// When there is nothing yet, the agent calls it again.
fn wait_for_comments(
    data_dir: &Path,
    given: &WaitForComments,
    listener: Listener,
    mut answer: WaitAnswer,
) {
    let seconds = given.seconds.unwrap_or(DEFAULT_WAIT).min(LONGEST_WAIT);
    let give_up_at = Instant::now() + Duration::from_secs(seconds);
    let ids: Vec<&str> = given.branches.iter().map(String::as_str).collect();
    let is_claude = listener.is_claude();
    let mut waiter = Waiter::new(
        data_dir,
        &ids,
        false,
        listener.called(given.name.as_deref()).for_seconds(seconds),
    );
    if !is_claude {
        waiter = waiter.without_command();
    }

    let result = loop {
        if answer.is_cancelled() {
            return;
        }
        let mut received = RECEIVED.lock().unwrap_or_else(PoisonError::into_inner);
        let delivered = waiter.deliver(&mut answer);
        received.extend(waiter.received.drain(..).map(|(before, now)| Received {
            request: answer.request.to_string(),
            before,
            now,
        }));
        drop(received);
        match delivered {
            Ok(0) if Instant::now() < give_up_at => thread::sleep(Duration::from_millis(500)),
            Ok(0) => {
                let mut lines = vec!["Nothing yet. Call wait_for_comments again.".to_string()];
                lines.append(&mut waiter.warnings);
                break Ok(lines.join("\n"));
            }
            Ok(_) => return,
            Err(problem) => break Err(problem),
        }
    };
    let sent = if answer.is_sent || answer.is_cancelled() {
        Ok(())
    } else {
        send_tool_result(&answer.request, result)
    };
    if let Err(error) = sent {
        eprintln!("Can't write the answer: {error}");
    }
}

impl WaitAnswer {
    /// Opens a wait. Do this before the next message is read, because that can cancel it.
    fn new(request: &Value, open_waits: &OpenWaits) -> Self {
        open_waits.lock().unwrap().insert(request.to_string());
        Self {
            request: request.clone(),
            open_waits: open_waits.clone(),
            text: Vec::new(),
            is_sent: false,
        }
    }

    /// Says if the agent stopped waiting for this answer.
    fn is_cancelled(&self) -> bool {
        let open_waits = self.open_waits.lock().unwrap();
        !open_waits.contains(&self.request.to_string())
    }
}

impl Drop for WaitAnswer {
    /// Forgets the wait when it ends, in whatever way that happens.
    fn drop(&mut self) {
        if let Ok(mut open_waits) = self.open_waits.lock() {
            open_waits.remove(&self.request.to_string());
        }
    }
}

impl Write for WaitAnswer {
    /// Keeps the text until all of it is there.
    fn write(&mut self, text: &[u8]) -> io::Result<usize> {
        self.text.extend(text);
        Ok(text.len())
    }

    /// Sends the answer. If the agent stopped waiting this fails, and the comments stay waiting.
    fn flush(&mut self) -> io::Result<()> {
        if self.is_cancelled() {
            return Err(io::Error::other("the agent stopped waiting"));
        }
        let text = String::from_utf8_lossy(&self.text);
        send_tool_result(&self.request, Ok(text.to_string()))?;
        self.is_sent = true;
        Ok(())
    }
}

/// Sends the result of a tool. A problem is a result too, so the agent can read it.
fn send_tool_result(id: &Value, result: Result<String, String>) -> io::Result<()> {
    let is_error = result.is_err();
    let text = result.unwrap_or_else(|problem| problem);
    send_result(
        id,
        json!({ "content": [{ "type": "text", "text": text }], "isError": is_error }),
    )
}

/// Sends an answer.
fn send_result(id: &Value, result: Value) -> io::Result<()> {
    send(&json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

/// Says that a message itself was wrong.
fn send_error(id: &Value, code: i32, problem: &str) -> io::Result<()> {
    send(&json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": problem } }))
}

/// Writes one message on one line. The lock keeps two threads from mixing their messages.
fn send(message: &Value) -> io::Result<()> {
    let mut output = io::stdout().lock();
    writeln!(output, "{message}")?;
    output.flush()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tests::{data_dir_with_branch, receive, review_with_mixed_lines};
    use crate::review::inbox;

    #[test]
    fn an_agent_hears_who_already_listens_to_its_branch() {
        let (data_dir, id) = data_dir_with_branch("who-listens");
        assert_eq!(who_already_listens(&data_dir, &id), "");
        let listener = Listener::default().called(Some("Night shift"));
        let mut waiter = Waiter::new(&data_dir, &[&id], false, listener);
        assert_eq!(waiter.deliver(&mut Vec::new()), Ok(0));
        let told = who_already_listens(&data_dir, &id);
        assert!(told.contains("Night shift"), "{told}");
        drop(waiter);
        std::fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn only_claude_code_hears_about_a_command_in_the_background() {
        let told = |is_claude| introduction(&Value::Null, is_claude)["instructions"].to_string();
        assert!(told(true).contains("Bash tool") && !told(false).contains("Bash tool"));
        assert!(told(true).contains("check my review") && !told(true).contains("HOW_TO_WAIT"));
    }

    #[test]
    fn only_claude_code_can_leave_out_the_folder() {
        let here = std::env::current_dir().unwrap();
        assert!(folder_to_review(None, true).is_ok());
        assert_eq!(folder_to_review(Some(here.clone()), false), Ok(here));
        for folder in [None, Some(PathBuf::from(".")), Some(PathBuf::from("app"))] {
            let problem = folder_to_review(folder, false).unwrap_err();
            assert!(problem.contains("worktree"), "{problem}");
        }
    }

    #[test]
    fn a_cancelled_wait_leaves_the_comment_for_the_next_one() {
        let (data_dir, id) = data_dir_with_branch("cancelled-wait");
        inbox::save(&data_dir, &id, &review_with_mixed_lines()).unwrap();
        let open_waits = OpenWaits::default();
        let mut answer = WaitAnswer::new(&json!(7), &open_waits);
        send_cancel(&data_dir, &open_waits, 7);

        let mut waiter = Waiter::new(&data_dir, &[&id], false, Listener::default());
        assert!(waiter.deliver(&mut answer).is_err());
        drop(waiter);
        assert_eq!(receive(&data_dir, &id).0, 1);
        std::fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn a_comment_in_an_answer_that_came_too_late_goes_to_the_next_wait() {
        let (data_dir, id) = data_dir_with_branch("too-late");
        inbox::save(&data_dir, &id, &review_with_mixed_lines()).unwrap();
        let open_waits = OpenWaits::default();
        let given = WaitForComments {
            branches: vec![id.clone()],
            seconds: Some(0),
            name: None,
        };
        let wait = |request: u32| {
            let answer = WaitAnswer::new(&json!(request), &open_waits);
            wait_for_comments(&data_dir, &given, Listener::default(), answer);
            inbox::sent_files(&data_dir, &id).unwrap().len()
        };
        assert_eq!(wait(801), 0);
        send_cancel(&data_dir, &open_waits, 802);
        assert_eq!(inbox::sent_files(&data_dir, &id).unwrap().len(), 0);
        send_cancel(&data_dir, &open_waits, 801);
        assert_eq!(inbox::sent_files(&data_dir, &id).unwrap().len(), 1);
        assert_eq!(wait(803), 0);
        std::fs::remove_dir_all(data_dir).unwrap();
    }

    #[test]
    fn nothing_is_kept_about_a_call_that_ended() {
        let open_waits = OpenWaits::default();
        let first = WaitAnswer::new(&json!("first"), &open_waits);
        drop(WaitAnswer::new(&json!(2), &open_waits));
        send_cancel(Path::new(""), &open_waits, 2);
        send_cancel(Path::new(""), &open_waits, 3);
        assert!(!first.is_cancelled());
        drop(first);
        assert!(open_waits.lock().unwrap().is_empty());
    }

    fn send_cancel(data_dir: &Path, open_waits: &OpenWaits, request: u32) {
        let message =
            json!({ "method": "notifications/cancelled", "params": { "requestId": request } });
        super::receive(data_dir, open_waits, &mut Listener::default(), &message).unwrap();
    }
}
