//! Runs `nitling setup` in a folder of its own, with a made-up `claude` that writes down what it was asked.
//! The PATH has nothing else and the home folder is made up, so your own agents and their files are never changed.

use std::fs;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

const PROGRAM: &str = env!("CARGO_BIN_EXE_nitling");

/// A home folder for one test. The space is there because many people have one in their name.
struct Home {
    folder: PathBuf,
}

impl Home {
    fn new(test_name: &str) -> Self {
        let folder = format!("nitling-{test_name}-{}/Ada Example", std::process::id());
        let folder = std::env::temp_dir().join(folder);
        fs::create_dir_all(folder.join("bin")).unwrap();
        Self { folder }
    }

    /// `claude mcp get` finds a server or not, and every other command works or not.
    fn with_claude(self, knows_nitling: bool, works: bool) -> Self {
        let (found, done) = (i32::from(!knows_nitling), i32::from(!works));
        let log = self.folder.join("asked.txt");
        let log = log.display();
        if cfg!(windows) {
            let script = format!(
                "@echo off\r\necho %*>>\"{log}\"\r\nif \"%1\"==\"mcp\" exit /b {found}\r\necho No plugins today\r\nexit /b {done}\r\n"
            );
            fs::write(self.folder.join("bin/claude.cmd"), script).unwrap();
        } else {
            let script = format!(
                "#!/bin/sh\necho \"$@\" >> '{log}'\n[ \"$1\" = mcp ] && exit {found}\necho No plugins today\nexit {done}\n"
            );
            let file = self.folder.join("bin/claude");
            fs::write(&file, script).unwrap();
            make_executable(&file);
        }
        self
    }

    fn installed(&self) -> PathBuf {
        let folder = match cfg!(windows) {
            true => "Programs/nitling/nitling.exe",
            false => ".local/lib/nitling/nitling",
        };
        self.folder.join(folder)
    }

    fn setup(&self, program: &Path) -> Output {
        let free_port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr();
        Command::new(program)
            .arg("setup")
            .env("HOME", &self.folder)
            .env("LOCALAPPDATA", &self.folder)
            .env("USERPROFILE", &self.folder)
            .env_remove("CODEX_HOME")
            .env("PATH", self.folder.join("bin"))
            .env("NITLING_PORT", free_port.unwrap().port().to_string())
            .output()
            .unwrap()
    }

    fn asked_claude(&self) -> String {
        fs::read_to_string(self.folder.join("asked.txt")).unwrap_or_default()
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(self.folder.parent().unwrap());
    }
}

#[cfg(unix)]
fn make_executable(file: &Path) {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(file, fs::Permissions::from_mode(0o755)).unwrap();
}

#[cfg(windows)]
fn make_executable(_: &Path) {}

fn text(output: &Output) -> String {
    let all = [output.stdout.clone(), output.stderr.clone()].concat();
    String::from_utf8(all).unwrap()
}

fn version_of(program: &Path) -> String {
    text(&Command::new(program).arg("--version").output().unwrap())
}

#[test]
fn setup_can_run_again_and_replaces_an_old_version() {
    let home = Home::new("setup-twice").with_claude(false, true);
    let first = home.setup(PROGRAM.as_ref());
    assert!(first.status.success(), "{}", text(&first));
    fs::write(home.installed(), "an old version").unwrap();
    let second = home.setup(PROGRAM.as_ref());
    assert!(second.status.success(), "{}", text(&second));

    let program = home.installed();
    assert_eq!(version_of(&program), version_of(PROGRAM.as_ref()));
    let folder = program.parent().unwrap();
    assert_eq!(fs::read_dir(folder).unwrap().count(), 2, "leftovers");

    let plugin = folder.join("claude-code");
    let server = fs::read(plugin.join("nitling/.mcp.json")).unwrap();
    let server: serde_json::Value = serde_json::from_slice(&server).unwrap();
    let command = server["mcpServers"]["nitling"]["command"].as_str().unwrap();
    assert_eq!(Path::new(command), program);
    let asked = home.asked_claude();
    assert!(asked.contains("Ada Example"), "{asked}");
    assert!(
        asked.contains("plugin install nitling@nitling-local"),
        "{asked}"
    );
}

#[test]
fn a_nitling_that_was_added_by_hand_stays_the_only_one() {
    let home = Home::new("setup-by-hand").with_claude(true, true);
    let output = home.setup(PROGRAM.as_ref());
    assert!(output.status.success(), "{}", text(&output));
    assert!(!home.asked_claude().contains("plugin"));
    assert!(text(&output).contains("claude mcp remove"));
}

#[test]
fn the_program_is_installed_when_claude_code_is_missing_or_fails() {
    let missing = Home::new("setup-no-claude");
    let output = missing.setup(PROGRAM.as_ref());
    assert!(output.status.success(), "{}", text(&output));
    assert!(text(&output).contains("Claude Code wasn't found"));
    assert!(missing.installed().exists());

    let broken = Home::new("setup-broken-claude").with_claude(false, false);
    let output = broken.setup(PROGRAM.as_ref());
    assert!(!output.status.success());
    assert!(text(&output).contains("No plugins today"));
    assert!(broken.installed().exists());
}

/// Only Windows refuses to replace a program that runs.
#[cfg(windows)]
#[test]
fn an_old_version_that_runs_goes_on_and_is_cleared_away_later() {
    use std::io::{BufRead, BufReader, Write};
    use std::process::Stdio;

    let home = Home::new("setup-running");
    home.setup(PROGRAM.as_ref());
    let mut running = Command::new(home.installed())
        .arg("mcp")
        .env("NITLING_DATA_DIR", &home.folder)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let newer = home.folder.join("newer.exe");
    let mut contents = fs::read(PROGRAM).unwrap();
    contents.push(0);
    fs::write(&newer, &contents).unwrap();

    let update = home.setup(&newer);
    assert!(update.status.success(), "{}", text(&update));
    assert!(fs::read(home.installed()).unwrap() == contents);
    let mut answer = String::new();
    writeln!(
        running.stdin.as_mut().unwrap(),
        r#"{{"id":1,"method":"ping"}}"#
    )
    .unwrap();
    BufReader::new(running.stdout.as_mut().unwrap())
        .read_line(&mut answer)
        .unwrap();
    assert!(answer.contains("result"), "{answer}");

    drop(running.stdin.take());
    running.wait().unwrap();
    home.setup(&newer);
    let folder = home.installed().parent().unwrap().to_owned();
    assert_eq!(fs::read_dir(folder).unwrap().count(), 2, "leftovers");
}
