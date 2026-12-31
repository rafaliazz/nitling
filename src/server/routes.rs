//! Answers the browser.
//! Comments steer an agent that can run commands, so only our own page may send them.

use std::collections::HashMap;
use std::hint::black_box;
use std::io::{Cursor, Read};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tiny_http::{Header, Method, Request, Response, Server};

use super::cache::{Cache, ToPrepare};
use super::page::{self, PageFile};
use crate::agent;
use crate::branches::{self, Branch, KnownAncestors};
use crate::git;
use crate::git::code::{self, Answer, KnownFiles, ShownCommits};
use crate::git::commits::{self, Commits};
use crate::git::since::{self, Range};
use crate::platform;
use crate::review::conversation;
use crate::review::reviewer::{self, Refusal};
use crate::storage::random;

pub const SECRET_HEADER: &str = "X-Nitling-Secret";
const LARGEST_BODY: usize = 1024 * 1024;
const LARGEST_BODY_TO_SKIP: usize = 16 * LARGEST_BODY;
const TIME_TO_FINISH: Duration = Duration::from_secs(2);
const CONTENT_SECURITY_POLICY: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; \
    base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

type Reply = Response<Cursor<Vec<u8>>>;

/// Everything the requests share.
struct App {
    address: String,
    origin: String,
    secret: String,
    pages: HashMap<String, PageFile>,
    data_dir: PathBuf,
    saving: Mutex<()>,
    shown_commits: ShownCommits,
    known_files: KnownFiles,
    known_ancestors: KnownAncestors,
    cache: Cache,
    to_prepare: ToPrepare,
    is_page_open: AtomicBool,
    is_stopping: AtomicBool,
}

/// Only this computer can open this address.
pub fn address(port: u16) -> String {
    format!("127.0.0.1:{port}")
}

/// Starts the page and answers until it is stopped.
/// Every start has a new secret. Other websites can't read our page, so they never learn it.
pub fn run(port: u16, data_dir: PathBuf, started_for: Option<&str>) -> Result<(), String> {
    let secret = random::hex(32)?;
    let address = address(port);
    let app = Arc::new(App {
        origin: format!("http://{address}"),
        address,
        pages: page::load(&secret)?,
        secret,
        data_dir,
        saving: Mutex::new(()),
        shown_commits: ShownCommits::default(),
        known_files: KnownFiles::default(),
        known_ancestors: KnownAncestors::default(),
        cache: Cache::default(),
        to_prepare: ToPrepare::default(),
        is_page_open: AtomicBool::new(false),
        is_stopping: AtomicBool::new(false),
    });
    let server = Server::http(&app.address).map_err(|error| {
        format!(
            "Can't listen on {}. Is Nitling already running? {error}",
            app.address
        )
    })?;
    if started_for.is_none() {
        println!("Nitling is ready on {}/", app.origin);
    }

    if let Some(id) = started_for {
        let (app, id) = (app.clone(), id.to_string());
        thread::spawn(move || open_page_once(&app, &id));
    }
    answer_until_stopped(&app, server);
    Ok(())
}

/// Gives every request its own thread.
/// When the page stops, the requests that still run get a moment to finish.
fn answer_until_stopped(app: &Arc<App>, server: Server) {
    let server = Arc::new(server);
    let (working, all_finished) = mpsc::channel::<()>();
    for request in server.incoming_requests() {
        let (app, server, working) = (app.clone(), server.clone(), working.clone());
        thread::spawn(move || {
            answer(&app, request);
            if app.is_stopping.load(Ordering::Relaxed) {
                server.unblock();
            }
            drop(working);
        });
    }
    drop(working);
    let _ = all_finished.recv_timeout(TIME_TO_FINISH);
}

/// Opens the browser for the first branch, but not when the page is still open in a tab.
/// Such a tab asks for the list again within a few seconds.
fn open_page_once(app: &App, id: &str) {
    if std::env::var_os("NITLING_NO_BROWSER").is_some() || branches::get(&app.data_dir, id).is_err()
    {
        return;
    }
    for _ in 0..60 {
        thread::sleep(Duration::from_millis(100));
        if app.is_page_open.load(Ordering::Relaxed) || app.is_stopping.load(Ordering::Relaxed) {
            return;
        }
    }
    platform::open_in_browser(&format!("{}/#{id}", app.origin));
}

/// Answers one request. After the list it prepares one branch,
/// so that nobody waits for it.
fn answer(app: &App, mut request: Request) {
    if request
        .body_length()
        .is_some_and(|length| length > LARGEST_BODY_TO_SKIP)
    {
        return refuse_without_reading(request);
    }
    let asks_for_list = request.url() == "/api/branches";
    let from_an_earlier_list = asks_for_list.then(|| app.to_prepare.take()).flatten();
    let reply = reply_to(app, &mut request);
    let _ = request.respond(reply);
    if let Some(id) = from_an_earlier_list {
        let _ = prepare(app, &id);
    }
}

/// Makes the answers that the page asks for first when you open a branch.
fn prepare(app: &App, id: &str) -> Result<(), String> {
    let branch = branches::get(&app.data_dir, id)?;
    commits_answer(app, &branch)?;
    let tip = git::latest_commit(&branch.source.worktree, &branch.source.branch)?;
    let reviews = conversation::load(&app.data_dir, id)?.reviews;
    let last_review = reviews.last().map(|review| review.commit.as_str());
    let from = last_review.filter(|commit| *commit != tip);
    let range = since::choose(&app.data_dir, &branch, from, None)?;
    diff_answer(app, &branch, range).map(|_| ())
}

/// Refuses a huge body. The rest is forgotten on purpose,
/// because `tiny_http` would first read all of it when the request is dropped.
fn refuse_without_reading(request: Request) {
    let unread = request.upgrade("HTTP/1.1", too_large());
    std::mem::forget(unread);
}

/// Checks who asks, and then finds the answer.
/// The host, the origin and the secret keep other websites out. Never skip them for a new address.
fn reply_to(app: &App, request: &mut Request) -> Reply {
    if header(request, "Host") != Some(&app.address) {
        return message(403, "Wrong host.");
    }
    if *request.method() == Method::Post && header(request, "Origin") != Some(&app.origin) {
        return message(403, "Wrong origin.");
    }
    let has_secret = header(request, SECRET_HEADER)
        .is_some_and(|given| is_same_secret(given.as_bytes(), app.secret.as_bytes()));
    let url = request.url().to_string();
    if url == "/api/branches" && header(request, "Sec-Fetch-Site").is_some() {
        app.is_page_open.store(true, Ordering::Relaxed);
    }
    if url.starts_with("/api/") && !has_secret {
        return message(403, "Wrong or missing secret. Reload the page.");
    }

    let parts: Vec<&str> = url.split('/').collect();
    match (request.method(), parts.as_slice()) {
        (Method::Get, ["", "api", "branches"]) => {
            let listed = branches::list_for_page(&app.data_dir, &app.known_ancestors);
            for branch in listed.iter().flatten() {
                if let Some(commit) = &branch.commit {
                    app.to_prepare.saw(&branch.id, commit);
                }
            }
            json(listed)
        }
        (Method::Get, ["", "api", "branches", id, "commits"]) => {
            with_branch(app, id, |branch| ready_json(read_commits(app, branch)))
        }
        (Method::Get, ["", "api", "branches", id, "rewritten", commit]) => {
            with_branch(app, id, |branch| read_rewritten(app, branch, commit))
        }
        (Method::Get, ["", "api", "branches", id, "uncommitted"]) => {
            with_branch(app, id, |branch| {
                json(Ok(git::count_uncommitted(&branch.source).ok()))
            })
        }
        (Method::Get, ["", "api", "branches", id, "threads"]) => with_branch(app, id, |branch| {
            json(conversation::load(&app.data_dir, &branch.id))
        }),
        (Method::Get, ["", "api", "branches", id, diff])
            if *diff == "diff" || diff.starts_with("diff?") =>
        {
            with_branch(app, id, |branch| read_diff(app, branch, diff))
        }
        (Method::Post, ["", "api", "branches", id, "code"]) => {
            with_branch(app, id, |branch| read_code(app, branch, request))
        }
        (Method::Post, ["", "api", "branches", id, "as-text"]) => {
            with_branch(app, id, |branch| write_as_text(app, branch, request))
        }
        (Method::Post, ["", "api", "branches", id, action @ ..]) => {
            with_branch(app, id, |branch| receive(app, branch, action, request))
        }
        (Method::Get, ["", "api", "data-dir"]) => json(Ok(&app.data_dir)),
        (Method::Post, ["", "api", "stop"]) => {
            app.is_stopping.store(true, Ordering::Relaxed);
            message(200, "Stopping.")
        }
        (Method::Get, _) => match app.pages.get(&url) {
            Some(page) => reply(200, page.content_type, page.body.clone()),
            None => message(404, "Not found."),
        },
        _ => message(405, "Not allowed."),
    }
}

/// Answers with a branch, or says that it doesn't exist.
fn with_branch(app: &App, id: &str, answer: impl FnOnce(&Branch) -> Reply) -> Reply {
    match branches::get(&app.data_dir, id) {
        Ok(branch) => answer(&branch),
        Err(problem) => message(404, &problem),
    }
}

/// Stores what the reviewer did. One at a time, or a comment sent twice could be stored twice.
fn receive(app: &App, branch: &Branch, action: &[&str], request: &mut Request) -> Reply {
    let body = match read_body(request) {
        Ok(body) => body,
        Err(refused) => return refused,
    };
    let _saving = app
        .saving
        .lock()
        .unwrap_or_else(|broken| broken.into_inner());
    let result = match action {
        ["comments"] => reviewer::send(&app.data_dir, branch, &body),
        ["looks-good"] => reviewer::looks_good(&app.data_dir, branch, &body),
        ["threads", "close-all"] => reviewer::close_all(&app.data_dir, branch, &body),
        ["threads", "undo-close-all"] => reviewer::undo_close_all(&app.data_dir, branch, &body),
        ["threads", thread, action] => reviewer::act(&app.data_dir, branch, thread, action, &body),
        _ => Err(Refusal::NotFound("Not found.".to_string())),
    };
    match result {
        Ok(()) => message(200, "Saved."),
        Err(refusal) => refused(refusal),
    }
}

/// The comments that no agent has, as text to copy. This stores nothing, and sends nothing to an agent.
fn write_as_text(app: &App, branch: &Branch, request: &mut Request) -> Reply {
    let body = match read_body(request) {
        Ok(body) => body,
        Err(refused) => return refused,
    };
    match reviewer::with_unsent(&app.data_dir, branch, &body) {
        Ok(conversation) => match agent::as_text(&app.data_dir, branch, conversation) {
            Some(text) => message(200, &text),
            None => message(409, "An agent has received all your comments."),
        },
        Err(refusal) => refused(refusal),
    }
}

/// The right HTTP status for each reason.
fn refused(refusal: Refusal) -> Reply {
    match refusal {
        Refusal::Invalid(problem) => message(400, &problem),
        Refusal::NotFound(problem) => message(404, &problem),
        Refusal::NotNow(problem) => message(409, &problem),
        Refusal::Failed(problem) => message(500, &problem),
    }
}

/// Reads the start and the end from `diff?from=...&to=...`.
fn read_points(diff: &str) -> Result<(Option<&str>, Option<&str>), String> {
    let (mut from, mut to) = (None, None);
    let points = diff.split_once('?').map_or("", |(_, points)| points);
    for point in points.split('&').filter(|point| !point.is_empty()) {
        match point.split_once('=') {
            Some(("from", commit)) => from = Some(commit),
            Some(("to", commit)) => to = Some(commit),
            _ => return Err("Not found.".to_string()),
        }
    }
    Ok((from, to))
}

/// The changed files, and remembers that the page saw these commits.
fn read_diff(app: &App, branch: &Branch, asked: &str) -> Reply {
    let range =
        read_points(asked).and_then(|(from, to)| since::choose(&app.data_dir, branch, from, to));
    let range = match range {
        Ok(range) => range,
        Err(problem) => return message(404, &problem),
    };
    let commit = range.commit().to_string();
    let diff = diff_answer(app, branch, range).map(|(diff, old_commit)| {
        let shown = [Some(commit), old_commit].into_iter().flatten();
        app.shown_commits.add(&branch.id, shown);
        diff
    });
    ready_json(diff)
}

/// The commits for the timeline, and remembers that the page saw them.
fn read_commits(app: &App, branch: &Branch) -> Result<Vec<u8>, String> {
    let answer = commits_answer(app, branch)?;
    let listed: Commits = serde_json::from_slice(&answer)
        .map_err(|error| format!("Can't read the list of commits: {error}"))?;
    app.shown_commits.add(&branch.id, listed.into_hashes());
    Ok(answer)
}

/// The list of commits, remembered until the branch or its base changes.
fn commits_answer(app: &App, branch: &Branch) -> Result<Vec<u8>, String> {
    let worktree = &branch.source.worktree;
    let tip = git::latest_commit(worktree, &branch.source.branch)?;
    let base = git::resolve_commit(worktree, &branch.base)?;
    let key = format!("commits {} {tip} {base}", branch.id);
    if let Some(known) = app.cache.get(&key) {
        return Ok(known);
    }
    let answer = to_json(&commits::list(
        &branch.source.plain_git_folder(),
        tip,
        &base,
    )?)?;
    app.cache.keep(key, &answer);
    Ok(answer)
}

/// The diff and the commit it starts at.
/// It is remembered by its exact commits, so an old diff is never shown for new code.
fn diff_answer(
    app: &App,
    branch: &Branch,
    range: Range,
) -> Result<(Vec<u8>, Option<String>), String> {
    let base = git::resolve_commit(&branch.source.worktree, &branch.base)?;
    let key = format!("diff {} {} {base} {}", branch.id, branch.base, range.key());
    let old_key = format!("old commit of {key}");
    if let (Some(known), Some(old_commit)) = (app.cache.get(&key), app.cache.get(&old_key)) {
        let old_commit = String::from_utf8(old_commit).ok();
        return Ok((known, old_commit.filter(|commit| !commit.is_empty())));
    }
    let diff = since::read_diff(branch, range)?;
    let answer = to_json(&diff)?;
    if diff.is_complete() {
        app.cache.keep(key, &answer);
        let old_commit = diff.old_commit.as_deref().unwrap_or_default();
        app.cache.keep(old_key, old_commit.as_bytes());
    }
    Ok((answer, diff.old_commit))
}

/// The lines that a branch higher in the stack rewrites.
fn read_rewritten(app: &App, branch: &Branch, commit: &str) -> Reply {
    if let Err(problem) = since::choose(&app.data_dir, branch, None, Some(commit)) {
        return message(404, &problem);
    }
    let listed = branches::list_for_page(&app.data_dir, &app.known_ancestors);
    ready_json(listed.and_then(|listed| {
        let stack: Vec<_> = listed
            .iter()
            .map(|other| (&other.id, &other.commit, &other.stacked_on))
            .collect();
        let key = format!("rewritten {} {commit} {stack:?}", branch.id);
        if let Some(known) = app.cache.get(&key) {
            return Ok(known);
        }
        let answer = to_json(&branches::find_rewritten(&listed, &branch.id, commit)?)?;
        app.cache.keep(key, &answer);
        Ok(answer)
    }))
}

/// Reads code for the Code tab, only at a commit that the page got from us.
fn read_code(app: &App, branch: &Branch, request: &mut Request) -> Reply {
    match code::read_request(request.as_reader()) {
        Ok(asked) if app.shown_commits.contains(&branch.id, &asked.commit) => {
            match code::answer(&branch.source, &asked, &app.known_files) {
                Ok(Answer::Picture {
                    content_type,
                    bytes,
                }) => reply(200, content_type, bytes),
                Ok(answer) => json(Ok(answer)),
                Err(refusal) => refused(refusal),
            }
        }
        Ok(_) => message(
            404,
            "Nitling started again and doesn't know this commit now. Reload the page, or show another commit.",
        ),
        Err(problem) => message(400, &problem),
    }
}

/// Reads what the page sent, up to the limit.
fn read_body(request: &mut Request) -> Result<Vec<u8>, Reply> {
    if request
        .body_length()
        .is_some_and(|length| length > LARGEST_BODY)
    {
        return Err(too_large());
    }
    let mut body = Vec::new();
    request
        .as_reader()
        .take(LARGEST_BODY as u64 + 1)
        .read_to_end(&mut body)
        .map_err(|_| message(400, "Can't read what the page sent."))?;
    if body.len() > LARGEST_BODY {
        return Err(too_large());
    }
    Ok(body)
}

/// The answer to a body that is too large.
fn too_large() -> Reply {
    message(413, "Too much text in one go.")
}

/// One header. When it is there twice it counts as missing, because we can't know which is right.
fn header<'a>(request: &'a Request, name: &'static str) -> Option<&'a str> {
    let mut matches = request
        .headers()
        .iter()
        .filter(|header| header.field.equiv(name));
    let only = matches.next()?;
    matches.next().is_none().then(|| only.value.as_str())
}

/// Always compares all of it, so the time it takes doesn't tell how much of a guess is right.
fn is_same_secret(given: &[u8], expected: &[u8]) -> bool {
    let differences = given
        .iter()
        .zip(expected)
        .fold(0, |found, (left, right)| found | (left ^ right));
    given.len() == expected.len() && black_box(differences) == 0
}

/// Sends a value as JSON, or the problem.
fn json(value: Result<impl Serialize, String>) -> Reply {
    ready_json(value.and_then(|value| to_json(&value)))
}

/// Writes a value as JSON.
fn to_json(value: &impl Serialize) -> Result<Vec<u8>, String> {
    serde_json::to_vec(value).map_err(|error| format!("Can't write the answer: {error}"))
}

/// Sends JSON that was already written, or the problem.
fn ready_json(body: Result<Vec<u8>, String>) -> Reply {
    match body {
        Ok(body) => reply(200, "application/json", body),
        Err(problem) => message(500, &problem),
    }
}

/// Sends a plain text.
fn message(status: u16, text: &str) -> Reply {
    reply(
        status,
        "text/plain; charset=utf-8",
        text.as_bytes().to_vec(),
    )
}

/// Every answer goes through here, so every answer has the headers that keep other sites out.
fn reply(status: u16, content_type: &str, body: Vec<u8>) -> Reply {
    let headers = [
        ("Content-Type", content_type),
        ("Content-Security-Policy", CONTENT_SECURITY_POLICY),
        ("Cross-Origin-Resource-Policy", "same-origin"),
        ("X-Content-Type-Options", "nosniff"),
        ("Cache-Control", "no-store"),
    ];
    let mut response = Response::from_data(body).with_status_code(status);
    for (name, value) in headers {
        let header = Header::from_bytes(name, value).expect("our own headers are plain ASCII");
        response.add_header(header);
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tests::{empty_data_dir, receive as receive_text};
    use crate::git::CheckedOut;
    use crate::review::{Review, inbox};
    use serde_json::Value;
    use std::fs;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpStream;
    use tiny_http::TestRequest;

    const HOST: (&str, &str) = ("Host", "127.0.0.1:4000");
    const ORIGIN: (&str, &str) = ("Origin", "http://127.0.0.1:4000");
    const SECRET: (&str, &str) = (SECRET_HEADER, "right-secret");
    const ONE_COMMENT: &str = r#"[{"id":"0b5c7a52-6d0f-4b43-9a39-0d6a4f3b8c11","path":"example.txt","commit":"abc123",
        "lines":[{"old":1,"new":null,"text":"old"}],"text":"Why?"}]"#;

    fn app_with_branches(test_name: &str) -> App {
        let app = App {
            address: HOST.1.to_string(),
            origin: ORIGIN.1.to_string(),
            secret: SECRET.1.to_string(),
            pages: HashMap::new(),
            data_dir: empty_data_dir(test_name),
            saving: Mutex::new(()),
            shown_commits: ShownCommits::default(),
            known_files: KnownFiles::default(),
            known_ancestors: KnownAncestors::default(),
            cache: Cache::default(),
            to_prepare: ToPrepare::default(),
            is_page_open: AtomicBool::new(false),
            is_stopping: AtomicBool::new(false),
        };
        for branch in ["one", "two"] {
            let source = CheckedOut {
                repo: "app".to_string(),
                git_folder: PathBuf::from("app/.git"),
                worktree: PathBuf::from("no-such-worktree"),
                branch: branch.to_string(),
            };
            branches::add(&app.data_dir, source, "main", branch).unwrap();
        }
        app
    }

    fn status(app: &App, method: Method, path: &str, headers: &[(&str, &str)]) -> u16 {
        let mut request = TestRequest::new()
            .with_method(method)
            .with_path(path)
            .with_body(ONE_COMMENT);
        for (name, value) in headers {
            request = request.with_header(Header::from_bytes(*name, *value).unwrap());
        }
        reply_to(app, &mut request.into()).status_code().0
    }

    fn received(app: &App, id: &str) -> usize {
        receive_text(&app.data_dir, id).0
    }

    #[test]
    fn only_the_own_page_can_send_comments() {
        let app = app_with_branches("refusals");
        let send = |headers: &[_]| {
            status(
                &app,
                Method::Post,
                "/api/branches/app-one/comments",
                headers,
            )
        };
        let refused: [&[(&str, &str)]; 10] = [
            &[ORIGIN, SECRET],
            &[("Host", "localhost:4000"), ORIGIN, SECRET],
            &[("Host", "example.com"), HOST, ORIGIN, SECRET],
            &[HOST, SECRET],
            &[HOST, ("Origin", "http://127.0.0.1:3000"), SECRET],
            &[HOST, ("Origin", "null"), SECRET],
            &[HOST, ORIGIN],
            &[HOST, ORIGIN, (SECRET_HEADER, "right-secreT")],
            &[HOST, ORIGIN, (SECRET_HEADER, "right")],
            &[HOST, ORIGIN, (SECRET_HEADER, "")],
        ];

        for headers in refused {
            assert_eq!(send(headers), 403, "{headers:?}");
        }
        assert_eq!(received(&app, "app-one"), 0);
        assert_eq!(send(&[HOST, ORIGIN, SECRET]), 200);
        assert_eq!(received(&app, "app-two"), 0);
        assert_eq!(received(&app, "app-one"), 1);
        fs::remove_dir_all(&app.data_dir).unwrap();
    }

    #[test]
    fn a_comment_sent_twice_at_the_same_moment_is_stored_once() {
        let app = app_with_branches("same-moment");
        let path = "/api/branches/app-one/comments";
        thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(|| status(&app, Method::Post, path, &[HOST, ORIGIN, SECRET]));
            }
        });
        assert_eq!(received(&app, "app-one"), 1);
        fs::remove_dir_all(&app.data_dir).unwrap();
    }

    #[test]
    fn reading_needs_the_secret_and_the_page_needs_the_host() {
        let app = app_with_branches("reading");
        for path in ["/api/branches", "/api/branches/app-one/diff"] {
            assert_eq!(status(&app, Method::Get, path, &[HOST]), 403);
            assert_eq!(status(&app, Method::Get, path, &[SECRET]), 403);
        }
        assert_eq!(
            status(&app, Method::Post, "/api/stop", &[HOST, ORIGIN]),
            403
        );
        assert!(!app.is_stopping.load(Ordering::Relaxed));
        let other_host = [("Host", "example.com")];
        assert_eq!(status(&app, Method::Get, "/", &other_host), 403);
        assert_eq!(
            status(&app, Method::Get, "/api/branches", &[HOST, SECRET]),
            200
        );
        fs::remove_dir_all(&app.data_dir).unwrap();
    }

    #[test]
    fn every_answer_keeps_other_websites_out() {
        let app = app_with_branches("own-headers");
        for path in ["/nowhere", "/api/branches"] {
            let host = Header::from_bytes(HOST.0, HOST.1).unwrap();
            let request = TestRequest::new().with_path(path).with_header(host);
            let reply = reply_to(&app, &mut request.into());
            let is_own = |header: &Header| {
                header.field.equiv("Cross-Origin-Resource-Policy") && header.value == "same-origin"
            };
            assert!(reply.headers().iter().any(is_own), "{path}");
        }
        fs::remove_dir_all(&app.data_dir).unwrap();
    }

    #[test]
    fn a_kept_answer_is_not_shown_after_the_base_a_review_or_the_stack_changed() {
        let app = app_with_branches("kept-answers");
        let repo = app.data_dir.join("repo");
        fs::create_dir_all(&repo).unwrap();
        let git = |arguments: &[&str]| {
            let own = ["-c", "user.name=Test", "-c", "user.email=test@localhost"];
            let own = [&own[..], &["-c", "commit.gpgsign=false"], arguments].concat();
            git::git_line(&repo, &own).unwrap()
        };
        let commit = |text: &str| {
            fs::write(repo.join("a.txt"), text).unwrap();
            git(&["add", "a.txt"]);
            git(&["commit", "-q", "-m", "change"]);
            git(&["rev-parse", "HEAD"])
        };
        let add = |base: &str, title: &str| {
            let source = git::read_checked_out(&repo).unwrap();
            branches::add(&app.data_dir, source, base, title).unwrap();
        };
        let ask = |what: &str| -> Value {
            let mut request = TestRequest::new().with_path(&format!("/api/branches/{what}"));
            for (name, value) in [HOST, SECRET] {
                request = request.with_header(Header::from_bytes(name, value).unwrap());
            }
            let reply = reply_to(&app, &mut request.into());
            assert_eq!(reply.status_code().0, 200, "{what}");
            serde_json::from_reader(reply.into_reader()).unwrap()
        };
        let review = |commit: &str| {
            let review = Review {
                branch: "low".to_string(),
                base: "main".to_string(),
                commit: Some(commit.to_string()),
                looks_good: true,
                comments: Vec::new(),
            };
            inbox::save(&app.data_dir, "repo-low", &review).unwrap();
        };

        git(&["init", "-q", "-b", "main"]);
        commit("start");
        git(&["switch", "-q", "-c", "low"]);
        let first = commit("first line");
        let lost = commit("lost line");
        git(&["reset", "-q", "--hard", &first]);
        let tip = commit("second line");
        add("main", "Low");

        let since_first = format!("repo-low/diff?from={first}");
        assert_eq!(ask(&since_first)["isReview"], false);
        review(&first);
        assert_eq!(ask(&since_first)["isReview"], true);

        review(&lost);
        let since_lost = format!("repo-low/diff?from={lost}");
        let object = repo.join(format!(".git/objects/{}/{}", &lost[..2], &lost[2..]));
        fs::rename(&object, repo.join("hidden")).unwrap();
        assert!(ask(&since_lost)["since"]["problem"].is_string());
        fs::rename(repo.join("hidden"), &object).unwrap();
        assert!(ask(&since_lost)["since"]["problem"].is_null());

        git(&["switch", "-q", "-c", "high"]);
        add("low", "High");
        let rewritten = format!("repo-low/rewritten/{tip}");
        assert!(ask(&rewritten)["files"]["a.txt"].is_null());
        commit("third line");
        assert!(ask(&rewritten)["files"]["a.txt"].is_array());

        let shown = || {
            let commits = ask("repo-low/commits")["commits"].as_array().unwrap().len();
            (ask("repo-low/diff")["files"][0]["oldText"].clone(), commits)
        };
        assert_eq!(shown(), ("start".into(), 2));
        git(&["branch", "-f", "main", &first]);
        assert_eq!(shown(), ("first line".into(), 1));
        fs::remove_dir_all(&app.data_dir).unwrap();
    }

    #[test]
    fn code_is_only_read_at_a_commit_the_page_showed() {
        let app = app_with_branches("shown-commits");
        app.shown_commits.add("app-one", ["abc".to_string()]);
        let ask = |id: &str, body: &'static str| {
            let mut request = TestRequest::new()
                .with_method(Method::Post)
                .with_path(&format!("/api/branches/{id}/code"))
                .with_body(body);
            for (name, value) in [HOST, ORIGIN, SECRET] {
                request = request.with_header(Header::from_bytes(name, value).unwrap());
            }
            reply_to(&app, &mut request.into()).status_code().0
        };
        assert_eq!(ask("app-one", r#"{"commit":"abc","ask":"files"}"#), 500);
        assert_eq!(ask("app-two", r#"{"commit":"abc","ask":"files"}"#), 404);
        assert_eq!(ask("app-one", r#"{"commit":"HEAD","ask":"files"}"#), 404);
        assert_eq!(ask("app-one", "{}"), 400);
        fs::remove_dir_all(&app.data_dir).unwrap();
    }

    #[test]
    fn code_can_be_read_at_every_commit_the_page_got_and_no_other() {
        let app = app_with_branches("listed-commits");
        let repo = app.data_dir.join("repo");
        fs::create_dir_all(&repo).unwrap();
        let git = |arguments: &[&str]| {
            let own = ["-c", "user.name=Test", "-c", "user.email=test@localhost"];
            let own = [&own[..], &["-c", "commit.gpgsign=false"], arguments].concat();
            git::git_line(&repo, &own).unwrap()
        };
        let commit = |message: &str| {
            git(&["commit", "-q", "--allow-empty", "-m", message]);
            git(&["rev-parse", "HEAD"])
        };
        let ask = |method: Method, what: &str, body: String| {
            let body: &'static str = body.leak();
            let mut request = TestRequest::new()
                .with_method(method)
                .with_path(&format!("/api/branches/repo-feat/{what}"))
                .with_body(body);
            for (name, value) in [HOST, ORIGIN, SECRET] {
                request = request.with_header(Header::from_bytes(name, value).unwrap());
            }
            reply_to(&app, &mut request.into()).status_code().0
        };
        let ask_code = |commit: &str| {
            let body = format!(r#"{{"commit":"{commit}","ask":"files"}}"#);
            ask(Method::Post, "code", body)
        };

        git(&["init", "-q", "-b", "main"]);
        let base = commit("base");
        git(&["switch", "-q", "-c", "feat"]);
        let first = commit("first");
        let lost = commit("lost");
        git(&["reset", "-q", "--hard", &first]);
        let tip = commit("second");
        let source = git::read_checked_out(&repo).unwrap();
        branches::add(&app.data_dir, source, "main", "Feat").unwrap();

        prepare(&app, "repo-feat").unwrap();
        assert_eq!(ask_code(&first), 404);
        assert_eq!(ask(Method::Get, "commits", String::new()), 200);
        for commit in [&first, &tip] {
            assert_eq!(ask_code(commit), 200, "{commit}");
        }
        for commit in [&base, &lost, "feat", "HEAD", &first[..8]] {
            assert_eq!(ask_code(commit), 404, "{commit}");
        }
        assert_eq!(ask(Method::Get, "diff", String::new()), 200);
        assert_eq!(ask_code(&base), 200);
        assert_eq!(ask_code(&lost), 404);
        fs::remove_dir_all(&app.data_dir).unwrap();
    }

    #[test]
    fn a_huge_or_stalled_body_does_not_end_or_block_the_page() {
        let app = Arc::new(app_with_branches("bodies"));
        let server = Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let running = thread::spawn({
            let app = app.clone();
            move || answer_until_stopped(&app, server)
        });
        let ask = |first_line: &str, host: &str, length: u64| {
            let mut connection = TcpStream::connect(("127.0.0.1", port)).unwrap();
            let time = Some(Duration::from_secs(10));
            connection.set_read_timeout(time).unwrap();
            let (origin, secret) = (ORIGIN.1, SECRET.1);
            write!(
                connection,
                "{first_line} HTTP/1.1\r\nHost: {host}\r\nOrigin: {origin}\r\n\
                 {SECRET_HEADER}: {secret}\r\nContent-Length: {length}\r\n\r\n"
            )
            .unwrap();
            connection
        };
        let status = |connection: &TcpStream| {
            let mut line = String::new();
            BufReader::new(connection).read_line(&mut line).unwrap();
            line.split(' ').nth(1).unwrap().to_string()
        };
        let send = "POST /api/branches/app-one/comments";

        for (first_line, host) in [(send, "example.com"), (send, HOST.1), ("GET /", HOST.1)] {
            let huge = ask(first_line, host, 1_000_000_000_000);
            assert_eq!(status(&huge), "413");
        }
        assert_eq!(status(&ask(send, HOST.1, 2_000_000)), "413");
        let _stalled = [ask(send, HOST.1, 5000), ask(send, "example.com", 5000)];
        assert_eq!(status(&ask("GET /api/branches", HOST.1, 0)), "200");
        assert_eq!(status(&ask("POST /api/stop", HOST.1, 0)), "200");
        let (finished, is_finished) = mpsc::channel();
        thread::spawn(move || finished.send(running.join().is_ok()));
        let limit = TIME_TO_FINISH + Duration::from_secs(3);
        assert_eq!(is_finished.recv_timeout(limit), Ok(true));
        fs::remove_dir_all(&app.data_dir).unwrap();
    }

    #[test]
    fn an_unknown_id_is_refused() {
        let app = app_with_branches("unknown-id");
        let headers = [HOST, ORIGIN, SECRET];
        for id in ["app-three", "", "..", "app-one%2f..", "..\\sent\\app-one"] {
            let path = format!("/api/branches/{id}/");
            assert_eq!(
                status(&app, Method::Get, &format!("{path}diff"), &headers),
                404
            );
            assert_eq!(
                status(&app, Method::Post, &format!("{path}comments"), &headers),
                404
            );
        }
        fs::remove_dir_all(&app.data_dir).unwrap();
    }
}
