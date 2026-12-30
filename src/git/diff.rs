//! Reads the changed files between two commits, with their full text before and after.

use std::collections::{HashMap, HashSet};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::Stdio;

use serde::Serialize;

use super::command::{ExtraObjects, command, git, git_line, git_with};
use super::picture;
use super::repo::resolve_commit;
use crate::review::hidden::hidden_characters;
use crate::review::printable;

pub const SUBMODULE_MODE: &str = "160000";
pub const LINK_MODE: &str = "120000";
const PROGRAM_MODE: &str = "100755";
pub const NOT_TEXT: &str = "Binary or not UTF-8 text, so it isn't shown.";
pub const LARGEST_FILE: u64 = 5 * 1024 * 1024;
const LARGEST_DIFF: u64 = 32 * 1024 * 1024;
const MOST_HIDDEN_LINES: usize = 10;
const TEXT_BEFORE: usize = 40;
const TEXT_AFTER: usize = 40;
const SAME_CONTENT: &str = "The content didn't change.";

/// One file in the diff. A note says why there is no text, or what else changed.
/// It is left out when there is something to see that the page doesn't show.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    pub status: String,
    pub old_path: Option<String>,
    pub old_text: Option<String>,
    pub new_text: Option<String>,
    pub old_picture: bool,
    pub new_picture: bool,
    pub note: Option<String>,
    pub left_out: bool,
    pub escaped_path: Option<String>,
    pub hidden: Option<Hidden>,
}

/// Warns about characters in new lines that the reviewer can't see.
#[derive(Serialize)]
pub struct Hidden {
    count: usize,
    lines: Vec<HiddenLine>,
}

/// One of those lines, with the hidden characters written out as codes.
#[derive(Serialize)]
struct HiddenLine {
    line: usize,
    text: String,
}

/// What a file holds, or why it can't be shown.
#[derive(Clone)]
pub enum Content {
    Missing,
    Text(String),
    Picture,
    NotText,
    LeftOut(String),
}

/// What the branch changed since it left the base. Also gives the commit where it left.
pub fn read_branch_diff(
    worktree: &Path,
    base: &str,
    commit: &str,
) -> Result<(String, Vec<ChangedFile>), String> {
    let base_commit = resolve_commit(worktree, base)?;
    let merge_base = git_line(worktree, &["merge-base", &base_commit, commit])?;
    let files = read_changed_files(worktree, &merge_base, commit, None)?;
    Ok((merge_base, files))
}

/// The text of one file at a commit, for a note on its lines.
pub fn read_file(worktree: &Path, commit: &str, path: &str) -> Result<String, String> {
    let arguments = ["ls-tree", "-r", "-z", "-l", "--full-tree", commit];
    let output = git(worktree, &arguments)?;
    let output = String::from_utf8_lossy(&output);
    let details = output
        .split_terminator('\0')
        .filter_map(|entry| entry.split_once('\t'))
        .find(|(_, name)| *name == path)
        .map(|(details, _)| details.split_whitespace().collect::<Vec<&str>>());
    let Some([mode, _, blob, size]) = details.as_deref() else {
        return Err(format!("There is no file {path} in commit {commit}."));
    };
    if let Some(note) = size.parse().ok().and_then(too_large) {
        return Err(format!("Can't read {path}. {note}"));
    }
    read_content(worktree, mode, blob)?
        .into_text()
        .ok_or(format!("{path} is not a text file."))
}

/// The files that differ between two commits, with their texts.
pub fn read_changed_files(
    worktree: &Path,
    old_tree: &str,
    new_tree: &str,
    extra_objects: Option<&ExtraObjects>,
) -> Result<Vec<ChangedFile>, String> {
    let output = git_with(
        worktree,
        extra_objects,
        &[
            "diff",
            "--raw",
            "-z",
            "--no-abbrev",
            "--find-renames",
            "--no-relative",
            "--ignore-submodules=none",
            "--no-ext-diff",
            "--no-textconv",
            old_tree,
            new_tree,
        ],
    )?;
    let output = String::from_utf8_lossy(&output);
    let mut fields = output.split_terminator('\0');
    let mut changes = Vec::new();

    while let Some(change) = fields.next() {
        let details: Vec<&str> = change.trim_start_matches(':').split(' ').collect();
        let [old_mode, new_mode, old_blob, new_blob, status] = details[..] else {
            return Err(format!("Can't read this line from git diff: {change}"));
        };
        let first_path = fields.next().ok_or("git diff left out a file name.")?;
        let (old_path, path) = if status.starts_with(['R', 'C']) {
            let new_path = fields.next().ok_or("git diff left out a file name.")?;
            (Some(first_path.to_string()), new_path)
        } else {
            (None, first_path)
        };

        changes.push((
            path.to_string(),
            status[..1].to_string(),
            old_path,
            (old_mode.to_string(), old_blob.to_string()),
            (new_mode.to_string(), new_blob.to_string()),
        ));
    }

    let blobs: Vec<&str> = changes
        .iter()
        .flat_map(|(_, _, _, old, new)| [old, new])
        .filter(|(mode, blob)| mode != SUBMODULE_MODE && !is_missing(blob))
        .map(|(_, blob)| blob.as_str())
        .collect();
    let contents = read_blobs(worktree, extra_objects, &blobs)?;
    let content = |(mode, blob): &(String, String)| match contents.get(blob) {
        _ if mode == SUBMODULE_MODE => Content::Missing,
        Some(content) => content.clone(),
        None => Content::Missing,
    };
    Ok(changes
        .iter()
        .map(|(path, status, old_path, old, new)| {
            let mut file = changed_file(path, status, old_path.clone(), content(old), content(new));
            if old.1 == new.1 && file.new_picture {
                file.old_picture = false;
                file.note = Some(SAME_CONTENT.to_string());
            }
            let about = [about_mode(old, new), file.note];
            let about: Vec<String> = about.into_iter().flatten().collect();
            file.note = (!about.is_empty()).then(|| about.join(" "));
            file
        })
        .collect())
}

/// Says what the text can't show: a link, a submodule, or a file that became a program.
fn about_mode(
    (old_mode, old): &(String, String),
    (mode, new): &(String, String),
) -> Option<String> {
    let text = match (old_mode.as_str(), mode.as_str()) {
        (SUBMODULE_MODE, SUBMODULE_MODE) => {
            format!("This is another git repo (a submodule). It goes from commit {old} to {new}.")
        }
        (_, SUBMODULE_MODE) => {
            format!("This is another git repo now (a submodule), at commit {new}.")
        }
        (SUBMODULE_MODE, LINK_MODE) => {
            format!(
                "This was another git repo (a submodule), at commit {old}. It is a link now. \
                 The line is where it goes."
            )
        }
        (SUBMODULE_MODE, _) => {
            format!("This was another git repo (a submodule), at commit {old}.")
        }
        (LINK_MODE, LINK_MODE) => "This is a link. The lines are where it goes.".to_string(),
        (_, LINK_MODE) if is_missing(old) => {
            "This is a new link. The line is where it goes.".to_string()
        }
        (_, LINK_MODE) => {
            "This was a file and is a link now. The new line is where it goes.".to_string()
        }
        (LINK_MODE, _) if is_missing(new) => "This was a link.".to_string(),
        (LINK_MODE, _) => "This was a link and is a file now.".to_string(),
        (before, PROGRAM_MODE) if before != PROGRAM_MODE && !is_missing(old) => {
            format!("The file can be run as a program now (mode {before} to {mode}).")
        }
        (PROGRAM_MODE, now) if now != PROGRAM_MODE && !is_missing(new) => {
            format!("The file can't be run as a program any more (mode {old_mode} to {now}).")
        }
        _ => return None,
    };
    Some(text)
}

/// A note for a file that is too large to show.
pub fn too_large(size: u64) -> Option<String> {
    (size > LARGEST_FILE)
        .then(|| format!("This file is too large to show ({}).", in_megabytes(size)))
}

/// A note when this file, or all files together, would take too much memory.
fn why_left_out(size: u64, room: u64) -> Option<String> {
    let no_room = || {
        format!(
            "The changed files are too large to show them all at once, so this one ({}) is left out.",
            in_megabytes(size)
        )
    };
    too_large(size).or_else(|| (size > room).then(no_room))
}

/// A size that people can read.
fn in_megabytes(size: u64) -> String {
    format!("{:.1} MB", size as f64 / (1024.0 * 1024.0))
}

/// Reads many files with one git process, because starting git for each file is slow.
/// Git tells the size first, so a huge file is skipped before it fills the memory.
pub fn read_blobs(
    worktree: &Path,
    extra_objects: Option<&ExtraObjects>,
    blobs: &[&str],
) -> Result<HashMap<String, Content>, String> {
    let mut contents = HashMap::new();
    if blobs.is_empty() {
        return Ok(contents);
    }
    let failed = |error| format!("Can't read the files from git: {error}");
    let mut git = command(worktree, extra_objects)?
        .args(["cat-file", "--batch"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(failed)?;
    let mut questions = git.stdin.take().ok_or("Can't write to git.")?;
    let mut answers = BufReader::new(git.stdout.take().ok_or("Can't read from git.")?);

    let mut room = LARGEST_DIFF;
    for blob in blobs {
        if contents.contains_key(*blob) {
            continue;
        }
        writeln!(questions, "{blob}").map_err(failed)?;
        let mut header = String::new();
        answers.read_line(&mut header).map_err(failed)?;
        let size = match header.split_whitespace().collect::<Vec<&str>>()[..] {
            [_, "blob", size] => size.parse::<u64>().ok(),
            _ => None,
        };
        let size = size.ok_or(format!("git can't find the content {blob}."))?;
        let mut answer = answers.by_ref().take(size + 1);
        let content = match why_left_out(size, room) {
            Some(note) => {
                io::copy(&mut answer, &mut io::sink()).map_err(failed)?;
                Content::LeftOut(note)
            }
            None => {
                let mut bytes = vec![0; size as usize + 1];
                answer.read_exact(&mut bytes).map_err(failed)?;
                bytes.pop();
                let content = text_or_not(bytes);
                if let Content::Text(_) = content {
                    room -= size;
                }
                content
            }
        };
        contents.insert(blob.to_string(), content);
    }
    drop(questions);
    git.wait().map_err(failed)?;
    Ok(contents)
}

/// Puts one file together for the page.
fn changed_file(
    path: &str,
    status: &str,
    old_path: Option<String>,
    old: Content,
    new: Content,
) -> ChangedFile {
    let old_picture = old.is_picture(old_path.as_deref().unwrap_or(path));
    let new_picture = new.is_picture(path);
    let (old_text, new_text, note) = match (old, new) {
        (Content::LeftOut(note), _) if new_picture => {
            (None, None, Some(format!("The old one isn't shown. {note}")))
        }
        (_, Content::LeftOut(note)) if old_picture => {
            (None, None, Some(format!("The new one isn't shown. {note}")))
        }
        (_, Content::LeftOut(note)) | (Content::LeftOut(note), _) => (None, None, Some(note)),
        (Content::NotText, _) | (_, Content::NotText) => (None, None, Some(NOT_TEXT.to_string())),
        (Content::Text(old), Content::Text(new)) if old == new => {
            (None, None, Some(SAME_CONTENT.to_string()))
        }
        (old, new) => (old.into_text(), new.into_text(), None),
    };
    let escaped_path = printable(path);
    ChangedFile {
        escaped_path: (escaped_path != path).then_some(escaped_path),
        hidden: new_text
            .as_deref()
            .and_then(|new| find_hidden(old_text.as_deref().unwrap_or_default(), new)),
        left_out: old_text.is_none()
            && new_text.is_none()
            && !(old_picture || new_picture)
            && note.as_deref() != Some(SAME_CONTENT),
        path: path.to_string(),
        status: status.to_string(),
        old_path,
        old_text,
        new_text,
        old_picture,
        new_picture,
        note,
    }
}

/// Looks for hidden characters in lines that weren't in the old text.
fn find_hidden(old: &str, new: &str) -> Option<Hidden> {
    if new.is_ascii() {
        return None;
    }
    let before: HashSet<&str> = old.lines().collect();
    let new = new.strip_prefix('\u{feff}').unwrap_or(new);
    let mut hidden = Hidden {
        count: 0,
        lines: Vec::new(),
    };
    for (line, text) in (1..).zip(new.lines()) {
        if text.is_ascii() || before.contains(text) {
            continue;
        }
        if let Some(first) = hidden_characters(text).first() {
            hidden.count += 1;
            if hidden.lines.len() < MOST_HIDDEN_LINES {
                let text = printable(&around(text, *first));
                hidden.lines.push(HiddenLine { line, text });
            }
        }
    }
    (hidden.count > 0).then_some(hidden)
}

/// The part of a long line around one place.
fn around(text: &str, place: usize) -> String {
    let before: Vec<char> = text[..place].chars().rev().take(TEXT_BEFORE).collect();
    let after = text[place..].chars().take(TEXT_AFTER);
    before.into_iter().rev().chain(after).collect()
}

impl Content {
    /// The text, if there is one.
    fn into_text(self) -> Option<String> {
        match self {
            Content::Text(text) => Some(text),
            Content::Missing | Content::Picture | Content::NotText | Content::LeftOut(_) => None,
        }
    }

    /// Says if the page can show it as a picture.
    pub fn is_picture(&self, path: &str) -> bool {
        match self {
            Content::Text(text) => picture::is_svg(path, text),
            Content::Picture => true,
            Content::Missing | Content::NotText | Content::LeftOut(_) => false,
        }
    }
}

/// Reads one file.
pub fn read_content(worktree: &Path, mode: &str, blob: &str) -> Result<Content, String> {
    if mode == SUBMODULE_MODE {
        return Ok(Content::NotText);
    }
    if is_missing(blob) {
        return Ok(Content::Missing);
    }
    git(worktree, &["cat-file", "blob", blob]).map(text_or_not)
}

/// Git writes a hash of only zeros when a side has no file.
fn is_missing(blob: &str) -> bool {
    blob.bytes().all(|digit| digit == b'0')
}

/// Text is valid UTF-8 without zero bytes. Everything else is a picture or another binary file.
fn text_or_not(bytes: Vec<u8>) -> Content {
    let not_text = match picture::kind_of(&bytes) {
        Some(_) => Content::Picture,
        None => Content::NotText,
    };
    if bytes.contains(&0) {
        return not_text;
    }
    String::from_utf8(bytes).map_or(not_text, Content::Text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent::tests::empty_data_dir;
    use crate::git;
    use std::fs;

    #[test]
    fn links_submodules_and_file_modes_are_named() {
        let repo = empty_data_dir("file-modes");
        fs::create_dir_all(&repo).unwrap();
        let run = |arguments: &[&str]| git::git_line(&repo, arguments).unwrap();
        run(&["init", "-q"]);
        fs::write(repo.join("text"), "../elsewhere").unwrap();
        fs::write(repo.join("other"), "../nowhere").unwrap();
        let text = run(&["hash-object", "-w", "text"]);
        let other = run(&["hash-object", "-w", "other"]);
        let (one, two) = ("1".repeat(40), "2".repeat(40));
        let tree = |entries: &[(&str, &str, &str)]| {
            run(&["read-tree", "--empty"]);
            for (mode, object, path) in entries {
                let entry = format!("{mode},{object},{path}");
                run(&["update-index", "--add", "--cacheinfo", &entry]);
            }
            run(&["write-tree"])
        };
        let old = tree(&[
            ("100644", &text, "becomes-link"),
            ("160000", &one, "module"),
            ("120000", &text, "moved-link"),
            ("100644", &text, "run.sh"),
            ("100755", &text, "stop.sh"),
            ("160000", &one, "was-module"),
        ]);
        let new = tree(&[
            ("120000", &text, "becomes-link"),
            ("160000", &two, "module"),
            ("120000", &other, "moved-link"),
            ("120000", &text, "new-link"),
            ("160000", &two, "new-module"),
            ("100755", &other, "run.sh"),
            ("100644", &text, "stop.sh"),
            ("100644", &text, "was-module"),
            ("100755", &text, "x-new.sh"),
        ]);
        let files = read_changed_files(&repo, &old, &new, None).unwrap();
        let expected = [
            ("becomes-link", "was a file and is a link now"),
            ("module", &format!("from commit {one} to {two}.")),
            ("moved-link", "is a link. The lines"),
            ("new-link", "is a new link"),
            ("new-module", &format!("at commit {two}.")),
            ("run.sh", "can be run as a program now"),
            ("stop.sh", "can't be run as a program any more"),
            ("was-module", &format!("at commit {one}.")),
        ];
        for (file, (path, part)) in files.iter().zip(expected) {
            let note = file.note.as_deref().unwrap_or_default();
            assert!(file.path == path && note.contains(part), "{path}: {note}");
        }
        assert!(files[8].note.is_none() && files.len() == 9);
        assert_eq!(files[5].new_text.as_deref(), Some("../nowhere"));
        assert!(files[6].note.as_ref().unwrap().ends_with(SAME_CONTENT));
        let left_out = files.iter().filter(|file| file.left_out);
        let left_out: Vec<&str> = left_out.map(|file| file.path.as_str()).collect();
        assert_eq!(left_out, ["module", "new-module"]);
        fs::remove_dir_all(repo).unwrap();
    }

    #[test]
    fn a_picture_is_shown_and_not_left_out() {
        let text = |text: &str| Content::Text(text.to_string());
        let file = changed_file("a.png", "M", None, Content::Picture, Content::Picture);
        assert!(file.old_picture && file.new_picture && !file.left_out && file.note.is_none());
        let pointer = text("version https://git-lfs.github.com/spec/v1\n");
        let file = changed_file("a.png", "M", None, pointer, Content::Picture);
        assert!(!file.old_picture && file.new_picture && file.old_text.is_some());
        let file = changed_file("a.svg", "A", None, Content::Missing, text("<svg/>"));
        assert!(!file.old_picture && file.new_picture && file.new_text.is_some());
        let script = text_or_not(b"GIF89a=1;alert(1)".to_vec());
        assert!(matches!(script, Content::Text(_)));
        let file = changed_file("a.zip", "A", None, Content::Missing, Content::NotText);
        assert!(file.left_out && file.note.as_deref() == Some(NOT_TEXT));
    }

    #[test]
    fn hidden_characters_in_new_lines_are_written_out() {
        let old = "same\u{202e}\nplain\n";
        let new = "\u{feff}same\u{202e}\nשלום 👩\u{200d}💻\nadmin\u{2066}\n";
        let text = |text: &str| Content::Text(text.to_string());
        let file = changed_file("a\u{200b}.py", "M", None, text(old), text(new));
        assert_eq!(file.escaped_path.as_deref(), Some(r"a\u{200b}.py"));
        let hidden = file.hidden.unwrap();
        assert_eq!((hidden.count, hidden.lines[0].line), (1, 3));
        assert_eq!(hidden.lines[0].text, r"admin\u{2066}");
        let file = changed_file("a.py", "A", None, Content::Missing, text("größer\n"));
        assert!(file.hidden.is_none() && file.escaped_path.is_none());
    }

    #[test]
    fn huge_files_and_too_many_large_ones_are_left_out() {
        let repo = empty_data_dir("huge-files");
        fs::create_dir_all(&repo).unwrap();
        let run = |arguments: &[&str]| {
            let own = ["-c", "user.name=Test", "-c", "user.email=test@localhost"];
            let own = [&own[..], &["-c", "commit.gpgsign=false"], arguments].concat();
            git::git_line(&repo, &own).unwrap()
        };
        let commit = || {
            run(&["add", "."]);
            run(&["commit", "-q", "-m", "change"]);
            run(&["rev-parse", "HEAD"])
        };
        let megabytes = |count: usize, letter: u8| [letter; 1024].repeat(1024 * count);
        run(&["init", "-q"]);
        fs::write(repo.join("huge.txt"), "small before\n").unwrap();
        let old = commit();
        fs::write(repo.join("huge.txt"), megabytes(6, b'x')).unwrap();
        for number in 0..8 {
            fs::write(
                repo.join(format!("large-{number}")),
                megabytes(4, b'a' + number),
            )
            .unwrap();
        }
        fs::write(repo.join("small.txt"), "still shown\n").unwrap();
        let new = commit();

        let files = read_changed_files(&repo, &old, &new, None).unwrap();
        let huge = &files[0];
        assert!(huge.left_out && huge.old_text.is_none() && huge.new_text.is_none());
        let note = huge.note.as_deref().unwrap_or_default();
        assert!(note.contains("6.0 MB"), "{note}");
        let is_shown = |file: &&ChangedFile| file.new_text.is_some() && file.note.is_none();
        assert_eq!(files[1..8].iter().filter(is_shown).count(), 7);
        let note = files[8].note.as_deref().unwrap_or_default();
        assert!(note.contains("4.0 MB"), "{note}");
        assert!(files[9].path == "small.txt" && is_shown(&&files[9]));

        let refused = read_file(&repo, &new, "huge.txt").unwrap_err();
        assert!(refused.contains("too large"), "{refused}");
        assert_eq!(
            read_file(&repo, &new, "small.txt").unwrap(),
            "still shown\n"
        );
        let tree = |commit: &str| run(&["rev-parse", &format!("{commit}^{{tree}}")]);
        let gone = git::find_gone_lines(&repo.join(".git"), &tree(&new), &[&tree(&old)]).unwrap();
        let is_gone = |path: &str| gone[0].contains_key(&(path.to_string(), 1));
        assert!(is_gone("small.txt") && !is_gone("huge.txt"));
        fs::remove_dir_all(repo).unwrap();
    }
}
