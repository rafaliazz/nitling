#![cfg(unix)]

mod common;

use std::fs::{self, File};
use std::net::TcpListener;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Command, Output, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use common::{PROGRAM, data_dir_with_branch, empty_folder, send_comment};

fn in_shell(data_dir: &Path, script: &str) -> Command {
    let mut command = Command::new("sh");
    command
        .args(["-c", script])
        .env("NITLING", PROGRAM)
        .env("NITLING_DATA_DIR", data_dir)
        .env("NITLING_NO_BROWSER", "1");
    command
}

fn receive(data_dir: &Path) -> String {
    let Output { stdout, stderr, .. } = in_shell(data_dir, r#""$NITLING" wait app-feat"#)
        .output()
        .unwrap();
    assert!(stderr.is_empty(), "{}", String::from_utf8_lossy(&stderr));
    String::from_utf8(stdout).unwrap()
}

#[test]
fn a_comment_that_nobody_can_read_is_not_received() {
    let data_dir = data_dir_with_branch("output");
    let comment = send_comment(&data_dir);
    let mut scripts = vec![
        r#""$NITLING" wait app-feat >&-"#,
        r#""$NITLING" wait app-feat >/dev/null"#,
        r#""$NITLING" wait app-feat 1<"$NITLING""#,
        r#"{ sleep 0.5; "$NITLING" wait app-feat; } | true"#,
    ];
    if cfg!(target_os = "linux") {
        scripts.push(r#""$NITLING" wait app-feat >/dev/full"#);
    }
    for script in scripts {
        let output = in_shell(&data_dir, script).output().unwrap();
        assert!(!output.stderr.is_empty(), "{script}");
        assert!(comment.exists(), "{script}");
    }
    assert!(receive(&data_dir).contains("Why twice?"));
    assert!(!comment.exists());
    fs::remove_dir_all(data_dir).unwrap();
}

#[test]
fn a_killed_wait_makes_room_for_the_next_one() {
    let data_dir = data_dir_with_branch("killed");
    let is_locked = |name: &str| {
        let Ok(file) = File::open(data_dir.join("locks").join(name)) else {
            return false;
        };
        let is_locked = file.try_lock().is_err();
        let _ = file.unlock();
        is_locked
    };
    let is_listening = || is_locked("app-feat.lock");
    let is_named = || is_locked("app-feat.json");

    let mut first = Command::new(PROGRAM)
        .args(["wait", "app-feat"])
        .env("NITLING_DATA_DIR", &data_dir)
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    for _ in 0..100 {
        if is_listening() && is_named() {
            break;
        }
        thread::sleep(Duration::from_millis(50));
    }
    assert!(is_listening() && is_named());
    first.kill().unwrap();
    first.wait().unwrap();
    assert!(!is_listening() && !is_named());

    send_comment(&data_dir);
    assert!(receive(&data_dir).contains("Why twice?"));
    fs::remove_dir_all(data_dir).unwrap();
}

#[test]
fn only_the_user_can_open_our_folders() {
    let home = empty_folder("home");
    let own = home.join("own");
    let shared = home.join("shared");
    fs::create_dir(&shared).unwrap();
    fs::set_permissions(&shared, fs::Permissions::from_mode(0o755)).unwrap();

    let make_folders = |data_dir: Option<&Path>, xdg: Option<&Path>| {
        let script = r#"umask 022; "$NITLING" remove no-such-branch"#;
        let mut command = in_shell(data_dir.unwrap_or(&home), script);
        command.env("HOME", &home).env_remove("XDG_DATA_HOME");
        if data_dir.is_none() {
            command.env_remove("NITLING_DATA_DIR");
        }
        if let Some(folder) = xdg {
            command.env("XDG_DATA_HOME", folder);
        }
        command.output().unwrap();
    };
    make_folders(None, None);
    make_folders(None, Some(&home.join("xdg")));
    make_folders(Some(&own), None);
    make_folders(Some(&shared), None);

    let mut expected = if cfg!(target_os = "macos") {
        vec![home.join("Library/Application Support/nitling")]
    } else {
        vec![home.join(".local/share/nitling"), home.join("xdg/nitling")]
    };
    expected.extend([own.join("locks"), shared.join("locks"), own]);
    for folder in expected {
        let mode = fs::metadata(&folder).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o700, "{}", folder.display());
    }
    let mode = fs::metadata(&shared).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o755);
    fs::remove_dir_all(home).unwrap();
}

#[test]
fn the_page_stays_when_the_agent_that_started_it_is_killed() {
    let data_dir = data_dir_with_branch("page");
    let web = data_dir.join("web");
    fs::create_dir_all(web.join("assets")).unwrap();
    let index = r#"<meta name="nitling-secret" content="__NITLING_SECRET__">"#;
    fs::write(web.join("index.html"), index).unwrap();
    let free = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = free.local_addr().unwrap().port().to_string();
    drop(free);

    let run = |script| {
        let mut command = in_shell(&data_dir, script);
        command
            .env("NITLING_PORT", &port)
            .env("NITLING_WEB_DIR", &web)
            .process_group(0);
        let (finished, output) = mpsc::channel();
        thread::spawn(move || finished.send(command.output().unwrap()));
        output.recv_timeout(Duration::from_secs(20))
    };
    let agent = run(r#"exec 3>&1; "$NITLING" start app-feat && kill -KILL 0"#);
    let stopped = run(r#""$NITLING" stop"#).unwrap();
    let agent = agent.expect("the page keeps the output of the agent open");
    assert_eq!(agent.status.code(), None, "{agent:?}");
    assert!(stopped.status.success(), "{stopped:?}");
    assert!(!run(r#""$NITLING" stop"#).unwrap().status.success());
    fs::remove_dir_all(data_dir).unwrap();
}
