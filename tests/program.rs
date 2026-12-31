mod common;

use std::fs::{self, File};
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::Path;
use std::process::{Command, Output, Stdio};
use std::thread;
use std::time::Duration;

use common::{PROGRAM, data_dir_with_branch, empty_folder, send_comment};

fn wait(data_dir: &Path, output: Stdio) -> Output {
    Command::new(PROGRAM)
        .args(["wait", "app-feat"])
        .env("NITLING_DATA_DIR", data_dir)
        .stdout(output)
        .stderr(Stdio::piped())
        .spawn()
        .unwrap()
        .wait_with_output()
        .unwrap()
}

fn ask_mcp(data_dir: &Path, calls: &[&str]) -> Vec<String> {
    let mut mcp = Command::new(PROGRAM)
        .arg("mcp")
        .env("NITLING_DATA_DIR", data_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut questions = mcp.stdin.take().unwrap();
    let mut answers = BufReader::new(mcp.stdout.take().unwrap()).lines();
    let told = calls
        .iter()
        .map(|call| {
            let start = r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":"#;
            writeln!(questions, "{start}{call}}}").unwrap();
            answers.next().unwrap().unwrap()
        })
        .collect();
    drop(questions);
    mcp.wait().unwrap();
    told
}

#[test]
fn a_review_can_be_finished_right_after_the_comments_came() {
    let data_dir = data_dir_with_branch("finish");
    let comment = send_comment(&data_dir);
    for number in 2..100 {
        fs::copy(
            &comment,
            comment.with_file_name(format!("{number:04}.json")),
        )
        .unwrap();
    }
    let answers = ask_mcp(
        &data_dir,
        &[
            r#"{"name":"wait_for_comments","arguments":{"branches":["app-feat"]}}"#,
            r#"{"name":"finish_review","arguments":{"branch":"app-feat"}}"#,
        ],
    );
    assert!(answers[0].contains("Why twice?"), "{}", answers[0]);
    assert!(answers[1].contains("off the page"), "{}", answers[1]);
    fs::remove_dir_all(data_dir).unwrap();
}

#[test]
fn an_agent_hears_that_another_session_gets_the_comments() {
    let data_dir = data_dir_with_branch("two-sessions");
    let wait = r#"{"name":"wait_for_comments","arguments":{"branches":["app-feat"],"seconds":0}}"#;
    let alone = ask_mcp(&data_dir, &[wait]);
    assert!(!alone[0].contains("Another wait"), "{}", alone[0]);

    fs::create_dir_all(data_dir.join("locks")).unwrap();
    let lock = File::create(data_dir.join("locks/app-feat.lock")).unwrap();
    lock.lock().unwrap();
    let second = ask_mcp(&data_dir, &[wait]);
    assert!(second[0].contains("Nothing yet"), "{}", second[0]);
    assert!(second[0].contains("Another wait"), "{}", second[0]);
    fs::remove_dir_all(data_dir).unwrap();
}

#[test]
fn a_wait_whose_session_was_killed_leaves_the_comment_for_the_next_one() {
    let data_dir = data_dir_with_branch("killed-session");
    let mut session = Command::new(PROGRAM)
        .arg("mcp")
        .env("NITLING_DATA_DIR", &data_dir)
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    let left_over = Command::new(PROGRAM)
        .args(["wait", "app-feat"])
        .env("NITLING_DATA_DIR", &data_dir)
        .env("CLAUDE_PID", session.id().to_string())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let is_waiting = || {
        File::open(data_dir.join("locks/app-feat.lock"))
            .is_ok_and(|lock| lock.try_lock_shared().is_err())
    };
    for _ in 0..100 {
        if is_waiting() {
            break;
        }
        thread::sleep(Duration::from_millis(100));
    }
    assert!(is_waiting());

    session.kill().unwrap();
    session.wait().unwrap();
    let comment = send_comment(&data_dir);
    let left_over = left_over.wait_with_output().unwrap();
    assert!(!left_over.status.success() && left_over.stdout.is_empty());
    assert!(comment.exists());

    let printed = wait(&data_dir, Stdio::piped()).stdout;
    assert!(String::from_utf8(printed).unwrap().contains("Why twice?"));
    fs::remove_dir_all(data_dir).unwrap();
}

#[test]
fn the_program_says_its_version() {
    let output = Command::new(PROGRAM).arg("--version").output().unwrap();
    let expected = format!("nitling {}\n", env!("CARGO_PKG_VERSION"));
    assert_eq!(String::from_utf8(output.stdout).unwrap(), expected);
}

#[test]
fn help_after_a_command_shows_the_help_and_changes_nothing() {
    let data_dir = data_dir_with_branch("help");
    for arguments in [
        ["note", "app-feat", "--help"].as_slice(),
        &["remove", "app-feat", "-h"],
        &["wait", "-h"],
        &["--help"],
    ] {
        let output = Command::new(PROGRAM)
            .args(arguments)
            .env("NITLING_DATA_DIR", &data_dir)
            .output()
            .unwrap();
        assert!(output.status.success(), "{arguments:?}: {output:?}");
        assert!(output.stdout.starts_with(b"Usage:"), "{arguments:?}");
    }
    assert!(data_dir.join("branches/app-feat.json").exists());
    fs::remove_dir_all(data_dir).unwrap();
}

#[test]
fn a_branch_is_not_stored_when_another_program_has_the_port() {
    let repo = empty_folder("port");
    let git = |arguments: &[&str]| {
        let own = ["-c", "user.name=Test", "-c", "user.email=test@localhost"];
        let mut git = Command::new("git");
        git.args(own).args(["-c", "commit.gpgsign=false"]);
        let output = git.args(arguments).current_dir(&repo).output().unwrap();
        assert!(output.status.success(), "{output:?}");
    };
    git(&["init", "-q", "-b", "main"]);
    git(&["commit", "-q", "--allow-empty", "-m", "Base"]);
    git(&["switch", "-q", "-c", "feat"]);
    git(&["commit", "-q", "--allow-empty", "-m", "Change"]);

    let other = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = other.local_addr().unwrap().port().to_string();
    thread::spawn(move || other.incoming().for_each(drop));
    let data_dir = repo.join("data");
    let added = Command::new(PROGRAM)
        .args(["add", "."])
        .current_dir(&repo)
        .env("NITLING_PORT", port)
        .env("NITLING_DATA_DIR", &data_dir)
        .output()
        .unwrap();
    let problem = String::from_utf8(added.stderr).unwrap();
    assert!(problem.contains("Another program"), "{problem}");
    assert!(!data_dir.exists());
    fs::remove_dir_all(repo).unwrap();
}

#[test]
fn a_comment_that_goes_nowhere_is_not_received() {
    let data_dir = data_dir_with_branch("nowhere");
    let comment = send_comment(&data_dir);
    let refused = wait(&data_dir, Stdio::null());
    assert!(!refused.status.success() && !refused.stderr.is_empty());
    assert!(comment.exists());

    let printed = wait(&data_dir, Stdio::piped()).stdout;
    assert!(String::from_utf8(printed).unwrap().contains("Why twice?"));
    assert!(!comment.exists());
    fs::remove_dir_all(data_dir).unwrap();
}

#[test]
fn a_comment_can_go_to_a_file() {
    let data_dir = data_dir_with_branch("to-a-file");
    let comment = send_comment(&data_dir);
    let file = data_dir.join("printed.txt");
    let output = File::create(&file).unwrap();
    assert!(wait(&data_dir, output.into()).status.success());
    assert!(fs::read_to_string(file).unwrap().contains("Why twice?"));
    assert!(!comment.exists());
    fs::remove_dir_all(data_dir).unwrap();
}
