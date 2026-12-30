//! Reads files and searches text at one commit, for the Code tab.
//! Everything comes from git, so nothing outside the repo can be read.

use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{self, BufRead, BufReader, Read};
use std::path::Path;
use std::process::{ChildStdout, Command, Stdio};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::git::{self, CheckedOut, Content, picture};
use crate::review::reviewer::Refusal;

const LARGEST_QUESTION: u64 = 1024 * 1024;
const LONGEST_SEARCH_TEXT: usize = 200;
const LONGEST_LINE: usize = 300;
const TEXT_BEFORE_MATCH: usize = 60;
const MOST_MATCHES: usize = 500;
const MOST_FILES_TO_READ: usize = 300;
const LARGEST_FILE_TO_READ: u64 = 512 * 1024;
const LARGEST_READ: u64 = 16 * 1024 * 1024;
const MOST_FILES_WITH_WORD: usize = 2000;
const MOST_KNOWN_COMMITS: usize = 4;
const SEARCH_TIME: Duration = Duration::from_secs(5);

/// The commits that the page got to see. Code is only read at these.
/// It still works after a rebase, when the old commit is no longer on the branch.
#[derive(Default)]
pub struct ShownCommits(Mutex<HashSet<(String, String)>>);

/// The file lists of the last few commits, because reading them again takes time.
#[derive(Default)]
pub struct KnownFiles(Mutex<VecDeque<(String, Arc<Vec<Entry>>)>>);

/// A question from the page about the code at one commit.
#[derive(Deserialize)]
pub struct Request {
    pub commit: String,
    #[serde(flatten)]
    question: Question,
}

/// What the page can ask.
#[derive(Deserialize)]
#[serde(tag = "ask", rename_all = "lowercase")]
enum Question {
    Files,
    File {
        path: String,
    },
    Picture {
        path: String,
    },
    Search {
        text: String,
        #[serde(default)]
        word: bool,
    },
    Read {
        paths: Vec<String>,
    },
    Word {
        text: String,
        endings: Vec<String>,
    },
}

/// The answer to a question. `Files` and `Word` both get a list of paths.
/// A picture isn't JSON: its bytes go out as they are.
#[derive(Serialize)]
#[serde(untagged)]
pub enum Answer {
    Files(Vec<String>),
    File(CodeFile),
    Search(SearchResult),
    Texts(Vec<Option<String>>),
    #[serde(skip)]
    Picture {
        content_type: &'static str,
        bytes: Vec<u8>,
    },
}

/// A file as git lists it.
struct Entry {
    path: String,
    mode: String,
    object: String,
    size: u64,
}

/// The text of a file, or a note that says why it isn't shown.
#[derive(Serialize)]
pub struct CodeFile {
    text: Option<String>,
    picture: bool,
    note: Option<String>,
}

/// The lines that were found, and a sentence when there are more.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    matches: Vec<Match>,
    cut_off: Option<String>,
}

/// One line that was found.
#[derive(Serialize)]
struct Match {
    path: String,
    line: u32,
    text: String,
}

impl ShownCommits {
    /// Remembers that the page got these commits.
    pub fn add(&self, id: &str, commits: impl IntoIterator<Item = String>) {
        let mut shown = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        shown.extend(commits.into_iter().map(|commit| (id.to_string(), commit)));
    }

    /// Says if the page got this commit for this branch.
    pub fn contains(&self, id: &str, commit: &str) -> bool {
        let shown = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        shown.contains(&(id.to_string(), commit.to_string()))
    }
}

impl KnownFiles {
    /// The files at a commit. Asks git only the first time.
    fn at(&self, worktree: &Path, commit: &str) -> Result<Arc<Vec<Entry>>, String> {
        let known = |lists: &VecDeque<(String, Arc<Vec<Entry>>)>| {
            let (_, entries) = lists.iter().find(|(known, _)| known == commit)?;
            Some(Arc::clone(entries))
        };
        let open = || self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(entries) = known(&open()) {
            return Ok(entries);
        }
        let entries = Arc::new(list_entries(worktree, commit)?);
        let mut lists = open();
        lists.push_back((commit.to_string(), Arc::clone(&entries)));
        if lists.len() > MOST_KNOWN_COMMITS {
            lists.pop_front();
        }
        Ok(entries)
    }
}

/// Reads the question, and stops when it is too long.
pub fn read_request(body: impl Read) -> Result<Request, String> {
    serde_json::from_reader(body.take(LARGEST_QUESTION))
        .map_err(|error| format!("Can't read the question: {error}"))
}

/// Answers one question of the page.
pub fn answer(repo: &CheckedOut, request: &Request, known: &KnownFiles) -> Result<Answer, Refusal> {
    let worktree = &repo.worktree;
    let commit = &request.commit;
    match &request.question {
        Question::Files => {
            let entries = known.at(worktree, commit)?;
            let paths = entries.iter().map(|entry| entry.path.clone()).collect();
            Ok(Answer::Files(paths))
        }
        Question::File { path } => {
            read_file(worktree, &known.at(worktree, commit)?, path).map(Answer::File)
        }
        Question::Picture { path } => read_picture(worktree, &known.at(worktree, commit)?, path),
        Question::Search { text, word } => {
            search(&repo.plain_git_folder(), commit, text, *word).map(Answer::Search)
        }
        Question::Read { paths } => {
            read_first_texts(worktree, &known.at(worktree, commit)?, paths).map(Answer::Texts)
        }
        Question::Word { text, endings } => {
            files_with_word(&repo.plain_git_folder(), commit, text, endings).map(Answer::Files)
        }
    }
}

/// Asks git for all files at a commit.
fn list_entries(worktree: &Path, commit: &str) -> Result<Vec<Entry>, String> {
    let arguments = ["ls-tree", "-r", "-z", "-l", "--full-tree", commit];
    let output = git::git(worktree, &arguments)?;
    String::from_utf8_lossy(&output)
        .split_terminator('\0')
        .map(|line| read_entry(line).ok_or(format!("Can't read this line from git: {line}")))
        .collect()
}

/// Reads one line of that list.
fn read_entry(line: &str) -> Option<Entry> {
    let (details, path) = line.split_once('\t')?;
    let mut details = details.split_whitespace();
    let mode = details.next()?.to_string();
    let object = details.nth(1)?.to_string();
    let size = details.next()?.parse().unwrap_or(0);
    Some(Entry {
        path: path.to_string(),
        mode,
        object,
        size,
    })
}

/// One file for the page, or a note for a link, a submodule or a file that is too large.
fn read_file(worktree: &Path, entries: &[Entry], path: &str) -> Result<CodeFile, Refusal> {
    let entry = find_entry(entries, path)?;
    if entry.mode == git::SUBMODULE_MODE {
        return Ok(only_note(format!(
            "This is another git repo (a submodule) at commit {}. Its files aren't shown.",
            entry.object
        )));
    }
    if let Some(note) = git::too_large(entry.size) {
        return Ok(only_note(note));
    }

    let content = git::read_content(worktree, &entry.mode, &entry.object)?;
    let is_picture = entry.mode != git::LINK_MODE && content.is_picture(path);
    match content {
        Content::Text(target) if entry.mode == git::LINK_MODE => Ok(only_note(format!(
            "This is a link to {target}. Nitling doesn't follow links."
        ))),
        Content::Text(text) => Ok(CodeFile {
            text: Some(text),
            picture: is_picture,
            note: None,
        }),
        Content::Picture => Ok(CodeFile {
            text: None,
            picture: true,
            note: None,
        }),
        Content::LeftOut(note) => Ok(only_note(note)),
        Content::NotText | Content::Missing => Ok(only_note(git::NOT_TEXT.to_string())),
    }
}

/// Finds a file in the list. A path that isn't in the commit gives nothing.
fn find_entry<'a>(entries: &'a [Entry], path: &str) -> Result<&'a Entry, Refusal> {
    entries
        .iter()
        .find(|entry| entry.path == path)
        .ok_or_else(|| Refusal::NotFound(format!("There is no file {path} in this commit.")))
}

/// The bytes of a picture, or why it can't be shown.
fn read_picture(worktree: &Path, entries: &[Entry], path: &str) -> Result<Answer, Refusal> {
    let entry = find_entry(entries, path)?;
    if entry.mode == git::SUBMODULE_MODE || entry.mode == git::LINK_MODE {
        let problem = "This is a link or another git repo. Nitling doesn't follow it.";
        return Err(Refusal::Invalid(problem.to_string()));
    }
    if let Some(note) = git::too_large(entry.size) {
        return Err(Refusal::Invalid(note));
    }
    let bytes = git::git(worktree, &["cat-file", "blob", &entry.object])?;
    let content_type = picture::content_type(path, &bytes).map_err(Refusal::Invalid)?;
    Ok(Answer::Picture {
        content_type,
        bytes,
    })
}

/// The texts of many files at once, to look for definitions.
/// The first ones that fit are read. The answer is shorter than the question when there are more.
fn read_first_texts(
    worktree: &Path,
    entries: &[Entry],
    paths: &[String],
) -> Result<Vec<Option<String>>, Refusal> {
    if paths.len() > MOST_FILES_TO_READ {
        return Err(Refusal::Invalid(format!(
            "Read at most {MOST_FILES_TO_READ} files at once."
        )));
    }
    let files: HashMap<&str, &Entry> = entries
        .iter()
        .filter(|entry| entry.mode != git::SUBMODULE_MODE && entry.mode != git::LINK_MODE)
        .filter(|entry| entry.size <= LARGEST_FILE_TO_READ)
        .map(|entry| (entry.path.as_str(), entry))
        .collect();

    let mut total = 0;
    let wanted: Vec<Option<&str>> = paths
        .iter()
        .map_while(|path| {
            let Some(entry) = files.get(path.as_str()) else {
                return Some(None);
            };
            total += entry.size;
            (total <= LARGEST_READ).then_some(Some(entry.object.as_str()))
        })
        .collect();
    let objects: Vec<&str> = wanted.iter().flatten().copied().collect();
    let contents = git::read_blobs(worktree, None, &objects)?;
    Ok(wanted
        .iter()
        .map(|object| match contents.get((*object)?) {
            Some(Content::Text(text)) => Some(text.clone()),
            _ => None,
        })
        .collect())
}

/// The files that contain a word, to know where a definition can be.
fn files_with_word(
    git_folder: &Path,
    commit: &str,
    word: &str,
    endings: &[String],
) -> Result<Vec<String>, Refusal> {
    check_search_text(word)?;
    let is_ending =
        |ending: &String| !ending.is_empty() && ending.bytes().all(|c| c.is_ascii_alphanumeric());
    if endings.is_empty() || !endings.iter().all(is_ending) {
        return Err(Refusal::Invalid(
            "Search in files with these endings only.".to_string(),
        ));
    }
    let mut command = grep(git_folder)?;
    command.args(["-l", "-w", "-e", word, commit, "--"]);
    command.args(endings.iter().map(|ending| format!("*.{ending}")));
    let start = commit.len() + 1;
    let (paths, stopped) = read_results(command, MOST_FILES_WITH_WORD, move |output| {
        let path = read_field(output, 0)?;
        Some(String::from_utf8_lossy(path.get(start..)?).to_string())
    })?;
    if matches!(stopped, Some(Stopped::TookTooLong)) {
        let problem = "Searching this repo took too long.";
        return Err(Refusal::Failed(problem.to_string()));
    }
    Ok(paths)
}

/// A file that is not shown, with the reason.
fn only_note(note: String) -> CodeFile {
    CodeFile {
        text: None,
        picture: false,
        note: Some(note),
    }
}

/// Refuses an empty search, more than one line, or a very long text.
fn check_search_text(text: &str) -> Result<(), Refusal> {
    if text.trim().is_empty() || text.contains(['\n', '\r', '\0']) {
        return Err(Refusal::Invalid("Search for one line of text.".to_string()));
    }
    if text.chars().count() > LONGEST_SEARCH_TEXT {
        return Err(Refusal::Invalid(format!(
            "Search for at most {LONGEST_SEARCH_TEXT} characters."
        )));
    }
    Ok(())
}

/// The part of the search command that is always the same.
fn grep(git_folder: &Path) -> Result<Command, String> {
    let mut command = git::command_without_attributes(git_folder)?;
    command
        .args(["grep", "-z", "-I", "--no-color", "--full-name"])
        .args(["--no-recurse-submodules", "--fixed-strings"]);
    Ok(command)
}

/// Searches text in all files at a commit.
fn search(
    git_folder: &Path,
    commit: &str,
    text: &str,
    is_word: bool,
) -> Result<SearchResult, Refusal> {
    check_search_text(text)?;
    let mut command = grep(git_folder)?;
    command
        .args(["-n", "--column", if is_word { "-w" } else { "-i" }])
        .args(["-e", text, commit]);
    let start = commit.len() + 1;
    let (matches, stopped) = read_results(command, MOST_MATCHES, move |output| {
        read_match(output, start)
    })?;
    let cut_off = stopped.map(|reason| match reason {
        Stopped::Full => {
            format!("Only the first {MOST_MATCHES} lines are shown. Type more to narrow it down.")
        }
        Stopped::TookTooLong => "The search took too long, so this isn't everything.".to_string(),
    });
    Ok(SearchResult { matches, cut_off })
}

/// Why a search ended early.
enum Stopped {
    Full,
    TookTooLong,
}

/// Reads results until there are enough, or until it takes too long. Then git is stopped.
/// A second thread reads, because a read by itself can't have a time limit.
fn read_results<T: Send + 'static>(
    mut command: Command,
    most: usize,
    mut read: impl FnMut(&mut BufReader<ChildStdout>) -> Option<T> + Send + 'static,
) -> Result<(Vec<T>, Option<Stopped>), Refusal> {
    let mut git = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Can't start the search: {error}"))?;
    let output = git
        .stdout
        .take()
        .ok_or_else(|| "Can't read the search results.".to_string())?;
    let (sender, receiver) = mpsc::sync_channel(most);
    thread::spawn(move || {
        let mut output = BufReader::new(output);
        while let Some(found) = read(&mut output) {
            if sender.send(found).is_err() {
                return;
            }
        }
    });

    let deadline = Instant::now() + SEARCH_TIME;
    let mut results = Vec::new();
    let stopped = loop {
        match receiver.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(_) if results.len() == most => break Some(Stopped::Full),
            Ok(found) => results.push(found),
            Err(RecvTimeoutError::Timeout) => break Some(Stopped::TookTooLong),
            Err(RecvTimeoutError::Disconnected) => break None,
        }
    };
    if stopped.is_some() {
        let _ = git.kill();
    }
    let status = git
        .wait()
        .map_err(|error| format!("The search stopped: {error}"))?;
    if stopped.is_none() && !matches!(status.code(), Some(0 | 1)) {
        let problem = "The search failed. The window where Nitling runs says why.";
        return Err(Refusal::Failed(problem.to_string()));
    }
    Ok((results, stopped))
}

/// Reads one result of `git grep`: path, line, column and the text of the line.
fn read_match(output: &mut impl BufRead, commit_length: usize) -> Option<Match> {
    let path = read_field(output, 0)?;
    let line = read_number(output)?;
    let column = read_number(output)?;
    Some(Match {
        path: String::from_utf8_lossy(path.get(commit_length..)?).to_string(),
        line,
        text: read_line_around(output, column as usize - 1)?,
    })
}

/// Reads a line or column number.
fn read_number(output: &mut impl BufRead) -> Option<u32> {
    let digits = String::from_utf8(read_field(output, 0)?).ok()?;
    digits.parse().ok().filter(|number| *number > 0)
}

/// Reads up to the next separator.
fn read_field(output: &mut impl BufRead, end: u8) -> Option<Vec<u8>> {
    let mut field = Vec::new();
    let length = output.read_until(end, &mut field).ok()?;
    if field.last() == Some(&end) {
        field.pop();
    }
    (length > 0).then_some(field)
}

/// The part of a very long line around the match, without keeping the whole line in memory.
fn read_line_around(output: &mut impl BufRead, match_start: usize) -> Option<String> {
    let mut line = Vec::new();
    let most = LONGEST_LINE + 1;
    output.take(most as u64).read_until(b'\n', &mut line).ok()?;
    if line.len() < most || line.ends_with(b"\n") {
        return Some(String::from_utf8_lossy(&line).trim_end().to_string());
    }
    let start = match_start.saturating_sub(TEXT_BEFORE_MATCH);
    let skipped = start.saturating_sub(line.len());
    io::copy(&mut output.take(skipped as u64), &mut io::sink()).ok()?;
    line.drain(..start.min(line.len()));
    let missing = LONGEST_LINE.saturating_sub(line.len());
    output
        .take(missing as u64)
        .read_until(b'\n', &mut line)
        .ok()?;
    if !line.ends_with(b"\n") {
        output.skip_until(b'\n').ok()?;
    }
    line.truncate(LONGEST_LINE);
    let part = String::from_utf8_lossy(&line);
    let part = part.trim_end().trim_matches(char::REPLACEMENT_CHARACTER);
    Some(part.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tests::empty_data_dir;
    use std::fs;

    #[test]
    fn files_and_search_come_from_the_commit_only() {
        let repo = empty_data_dir("code");
        fs::create_dir_all(&repo).unwrap();
        let run = |arguments: &[&str]| git::git(&repo, arguments).unwrap();
        run(&["init", "-q"]);
        fs::write(repo.join("-e"), "first\nsay \"$(x)\" <b>\n").unwrap();
        run(&["add", "."]);
        let author = ["-c", "user.name=a", "-c", "user.email=a@example.com"];
        run(&[&author[..], &["commit", "-qm", "one"]].concat());
        fs::write(repo.join("secret.txt"), "say \"$(x)\" secret").unwrap();
        let commit = git::resolve_commit(&repo, "HEAD").unwrap();

        let entries = list_entries(&repo, &commit).unwrap();
        let file = read_file(&repo, &entries, "-e").unwrap();
        assert_eq!(file.text.unwrap(), "first\nsay \"$(x)\" <b>\n");
        for path in ["secret.txt", "../code/-e", "./-e", ".git/config", ""] {
            let refused = read_file(&repo, &entries, path);
            assert!(matches!(refused, Err(Refusal::NotFound(_))), "{path}");
        }

        let found = search(&repo.join(".git"), &commit, "SAY \"$(x)", false).unwrap();
        assert_eq!(found.matches.len(), 1);
        assert_eq!(
            (found.matches[0].path.as_str(), found.matches[0].line),
            ("-e", 2)
        );
        assert!(
            search(&repo.join(".git"), &commit, "-e", false)
                .unwrap()
                .matches
                .is_empty()
        );
        for text in ["first\nsay", " ", &"a".repeat(201)] {
            let refused = search(&repo.join(".git"), &commit, text, false);
            assert!(matches!(refused, Err(Refusal::Invalid(_))), "{text}");
        }
        fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn a_picture_comes_from_the_commit_and_never_through_a_link() {
        let repo = empty_data_dir("pictures");
        fs::create_dir_all(repo.join("docs")).unwrap();
        let run = |arguments: &[&str]| {
            let author = ["-c", "user.name=a", "-c", "user.email=a@example.com"];
            git::git_line(&repo, &[&author[..], arguments].concat()).unwrap()
        };
        run(&["init", "-q"]);
        let png = b"\x89PNG\r\n\x1a\n\0";
        let names = ["docs/a b#1.png", "docs/größe%20.png"];
        for name in names {
            fs::write(repo.join(name), png).unwrap();
        }
        fs::write(repo.join("large.png"), [&png[..], &[0; 6 << 20]].concat()).unwrap();
        fs::write(repo.join("target"), "docs/a b#1.png").unwrap();
        run(&["add", "."]);
        let target = run(&["hash-object", "-w", "target"]);
        let link = format!("120000,{target},link.png");
        run(&["update-index", "--add", "--cacheinfo", &link]);
        run(&["commit", "-qm", "one"]);
        fs::write(repo.join("secret.png"), png).unwrap();

        let entries = list_entries(&repo, "HEAD").unwrap();
        for name in names {
            let found = read_picture(&repo, &entries, name).ok();
            assert!(
                matches!(found, Some(Answer::Picture { bytes, .. }) if bytes == png),
                "{name}"
            );
            assert!(read_file(&repo, &entries, name).unwrap().picture);
        }
        for name in ["link.png", "large.png", "target"] {
            let refused = read_picture(&repo, &entries, name);
            assert!(matches!(refused, Err(Refusal::Invalid(_))), "{name}");
        }
        for name in ["secret.png", "../pictures/large.png", "docs/../large.png"] {
            let refused = read_picture(&repo, &entries, name);
            assert!(matches!(refused, Err(Refusal::NotFound(_))), "{name}");
        }
        fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn attributes_in_the_branch_hide_nothing() {
        let repo = empty_data_dir("hidden-by-attributes");
        fs::create_dir_all(&repo).unwrap();
        let run = |arguments: &[&str]| {
            let author = ["-c", "user.name=a", "-c", "user.email=a@example.com"];
            git::git_line(&repo, &[&author[..], arguments].concat()).unwrap()
        };
        run(&["init", "-q"]);
        fs::write(repo.join("a.py"), "price = 1\n").unwrap();
        fs::write(repo.join(".gitattributes"), "* binary\n").unwrap();
        run(&["add", "."]);
        run(&["commit", "-qm", "one"]);
        let old = run(&["rev-parse", "HEAD"]);
        fs::write(repo.join("a.py"), "price = 2\nprice = 3\n").unwrap();
        run(&["commit", "-qam", "two"]);
        let tip = run(&["rev-parse", "HEAD"]);
        run(&["clone", "-q", "--bare", ".", "bare.git"]);
        let tree = |commit: &str| run(&["rev-parse", &format!("{commit}^{{tree}}")]);

        for git_folder in [repo.join(".git"), repo.join("bare.git")] {
            let found = search(&git_folder, &tip, "price", false).unwrap();
            assert_eq!(found.matches.len(), 2, "{}", git_folder.display());
            let found = files_with_word(&git_folder, &tip, "price", &["py".to_string()]);
            assert_eq!(found.unwrap(), ["a.py"]);
            let commits = git::commits::list(&git_folder, tip.clone(), &old).unwrap();
            let commits = serde_json::to_value(commits).unwrap();
            assert_eq!(commits["commits"][0]["lines"]["added"], 2);
            let gone = git::find_gone_lines(&git_folder, &tree(&old), &[&tree(&tip)]).unwrap();
            assert!(gone[0].contains_key(&("a.py".to_string(), 1)));
        }
        fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn a_match_far_along_a_very_long_line_shows_what_is_around_it() {
        let around = |start: usize, rest: usize| {
            let line = format!("{}needle{}\nnext", "<".repeat(start), ">".repeat(rest));
            let mut output = line.as_bytes();
            let text = read_line_around(&mut output, start).unwrap();
            assert_eq!(output, b"next");
            text
        };
        assert_eq!(around(2, 1), "<<needle>");
        assert_eq!(around(0, 294).len(), LONGEST_LINE);
        let left = "<".repeat(TEXT_BEFORE_MATCH);
        for start in [295, 360, 361, 362, 9000] {
            assert_eq!(around(start, 9), format!("{left}needle{}", ">".repeat(9)));
            assert_eq!(
                around(start, 9000),
                format!("{left}needle{}", ">".repeat(234))
            );
        }
    }

    #[test]
    fn many_files_are_read_at_once_and_only_from_the_commit() {
        let repo = empty_data_dir("code-read");
        fs::create_dir_all(&repo).unwrap();
        let run = |arguments: &[&str]| git::git(&repo, arguments).unwrap();
        run(&["init", "-q"]);
        fs::write(repo.join("a.py"), "price = 1\n").unwrap();
        fs::write(repo.join("b.py"), "prices = price\n").unwrap();
        fs::write(repo.join("c.py"), "prices = Price\n").unwrap();
        fs::write(repo.join("d.txt"), "price\n").unwrap();
        fs::write(repo.join("binary.py"), "price\0").unwrap();
        fs::write(repo.join("large.py"), " ".repeat(600 * 1024)).unwrap();
        fs::write(repo.join("half.py"), " ".repeat(512 * 1024)).unwrap();
        run(&["add", "."]);
        let author = ["-c", "user.name=a", "-c", "user.email=a@example.com"];
        run(&[&author[..], &["commit", "-qm", "one"]].concat());
        fs::write(repo.join("secret.py"), "price").unwrap();
        fs::write(repo.join("a.py"), "price = 2\n").unwrap();
        let commit = git::resolve_commit(&repo, "HEAD").unwrap();

        let asked = [
            "b.py",
            "secret.py",
            "../code-read/a.py",
            "binary.py",
            "large.py",
            "a.py",
        ];
        let entries = list_entries(&repo, &commit).unwrap();
        let texts = read_first_texts(&repo, &entries, &asked.map(str::to_string)).unwrap();
        let text = |content: &str| Some(content.to_string());
        assert_eq!(
            texts,
            [
                text("prices = price\n"),
                None,
                None,
                None,
                None,
                text("price = 1\n")
            ]
        );
        let too_many = vec!["a.py".to_string(); MOST_FILES_TO_READ + 1];
        assert!(read_first_texts(&repo, &entries, &too_many).is_err());

        let mut paths = vec!["half.py".to_string(); 40];
        paths[0] = "secret.py".to_string();
        let texts = read_first_texts(&repo, &entries, &paths).unwrap();
        assert_eq!(texts.len(), 33);
        assert!(texts[0].is_none() && texts[1..].iter().all(Option::is_some));

        let find = |ending: &str| {
            files_with_word(&repo.join(".git"), &commit, "price", &[ending.to_string()])
        };
        assert_eq!(find("py").unwrap(), ["a.py", "b.py"]);
        for ending in ["", "py --open-files-in-pager", "../x"] {
            assert!(matches!(find(ending), Err(Refusal::Invalid(_))), "{ending}");
        }
        fs::remove_dir_all(repo).unwrap();
    }
}
