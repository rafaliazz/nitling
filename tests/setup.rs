//! Runs `nitling setup` in a folder of its own, with made-up agents that write down what they were asked.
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

    /// A made-up agent. `mcp get` shows the server from `knows`, and every other command works or not.
    fn with(self, agent: &str, works: bool) -> Self {
        let done = i32::from(!works);
        let (log, server) = (self.asked_file(agent), self.server_file(agent));
        let (log, server) = (log.display(), server.display());
        if cfg!(windows) {
            let script = format!(
                "@echo off\r\necho %*>>\"{log}\"\r\nif \"%2\"==\"get\" if not exist \"{server}\" exit /b 1\r\nif \"%2\"==\"get\" type \"{server}\"\r\nif \"%2\"==\"get\" exit /b 0\r\necho No {agent} today\r\nexit /b {done}\r\n"
            );
            fs::write(self.folder.join(format!("bin/{agent}.cmd")), script).unwrap();
        } else {
            let script = format!(
                "#!/bin/sh\necho \"$@\" >> '{log}'\n[ \"$2\" = get ] && exec /bin/cat '{server}'\necho No {agent} today\nexit {done}\n"
            );
            let file = self.folder.join("bin").join(agent);
            fs::write(&file, script).unwrap();
            make_executable(&file);
        }
        self
    }

    /// From now on, this agent has a server `nitling` with this program.
    fn knows(self, agent: &str, program: &Path) -> Self {
        let server = serde_json::json!({ "transport": { "command": program } });
        fs::write(self.server_file(agent), server.to_string()).unwrap();
        self
    }

    fn server_file(&self, agent: &str) -> PathBuf {
        self.folder.join(format!("{agent}-server.json"))
    }

    fn asked_file(&self, agent: &str) -> PathBuf {
        self.folder.join(format!("{agent}-asked.txt"))
    }

    /// A made-up `copilot` that says this and ends with this code, whatever it is asked.
    fn with_copilot(self, says: &str, code: i32) -> Self {
        let (name, script) = match cfg!(windows) {
            true => (
                "copilot.cmd",
                format!("@echo off\r\necho {says}\r\nexit /b {code}\r\n"),
            ),
            false => (
                "copilot",
                format!("#!/bin/sh\necho '{says}'\nexit {code}\n"),
            ),
        };
        let file = self.folder.join("bin").join(name);
        fs::write(&file, script).unwrap();
        make_executable(&file);
        self
    }

    /// The file where Copilot looks for servers.
    fn copilot_file(&self) -> PathBuf {
        self.folder.join(".copilot/mcp-config.json")
    }

    fn skill(&self) -> PathBuf {
        self.folder.join(".agents/skills/nitling-review/SKILL.md")
    }

    /// The file where Cursor looks for servers.
    fn cursor_file(&self) -> PathBuf {
        self.folder.join(".cursor/mcp.json")
    }

    /// Cursor's servers are in a file of the user, and not in an answer of the program.
    fn with_cursor_file(self, contents: &str) -> Self {
        fs::create_dir_all(self.folder.join(".cursor")).unwrap();
        fs::write(self.cursor_file(), contents).unwrap();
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
            .env_remove("COPILOT_HOME")
            .env_remove("GEMINI_CLI_HOME")
            .env("PATH", self.folder.join("bin"))
            .env("NITLING_PORT", free_port.unwrap().port().to_string())
            .output()
            .unwrap()
    }

    /// Everything this agent was asked since the last time.
    fn asked(&self, agent: &str) -> String {
        let asked = fs::read_to_string(self.asked_file(agent)).unwrap_or_default();
        let _ = fs::remove_file(self.asked_file(agent));
        asked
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
    let home = Home::new("setup-twice").with("claude", true);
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
    assert!(!home.skill().exists(), "Claude Code has its own skill");
    assert!(text(&first).contains("I want to review this"));
    assert!(!text(&first).contains("Check my review"));
    let asked = home.asked("claude");
    assert!(asked.contains("Ada Example"), "{asked}");
    assert!(
        asked.contains("plugin install nitling@nitling-local"),
        "{asked}"
    );
}

#[test]
fn a_nitling_that_was_added_by_hand_stays_the_only_one() {
    let mine = Path::new("C:/tools/nitling.exe");
    let home = Home::new("setup-by-hand")
        .with("claude", true)
        .with("codex", true)
        .knows("claude", mine)
        .knows("codex", mine)
        .with("cursor", true)
        .with_cursor_file(r#"{"mcpServers":{"nitling":{"command":"C:/tools/nitling.exe"}}}"#);
    let cursor_file = fs::read_to_string(home.cursor_file()).unwrap();
    let output = home.setup(PROGRAM.as_ref());
    assert!(output.status.success(), "{}", text(&output));
    assert!(!home.asked("claude").contains("plugin"));
    assert!(text(&output).contains("claude mcp remove"));
    assert!(!home.asked("codex").contains("mcp add"));
    assert!(text(&output).contains("codex mcp remove"));
    assert!(text(&output).contains("take \"nitling\" out of"));
    assert_eq!(fs::read_to_string(home.cursor_file()).unwrap(), cursor_file);
    assert!(home.skill().exists());
}

#[test]
fn codex_is_connected_once_and_gets_the_skill() {
    let home = Home::new("setup-codex").with("codex", true);
    let first = home.setup(PROGRAM.as_ref());
    assert!(first.status.success(), "{}", text(&first));
    assert!(text(&first).contains("Codex is connected."));
    assert!(!text(&first).contains("Claude Code"), "{}", text(&first));
    let program = home.installed().to_string_lossy().replace('\\', "/");
    let asked = home.asked("codex").replace('"', "");
    let add = format!("mcp add nitling -- {program} mcp");
    assert!(asked.contains(&add), "{asked}");

    let installed = home.installed();
    let home = home.knows("codex", &installed);
    let second = home.setup(PROGRAM.as_ref());
    assert!(text(&second).contains("Codex was connected already."));
    assert!(!text(&second).contains("skill"), "{}", text(&second));
    assert!(!home.asked("codex").contains("mcp add"));
}

#[test]
fn cursor_is_connected_once_and_gets_the_skill() {
    for command in ["cursor", "grok-build", "cursor-agent", "grok"] {
        let home = Home::new(&format!("setup-{command}")).with(command, true);
        let first = home.setup(PROGRAM.as_ref());
        assert!(first.status.success(), "{}", text(&first));
        assert!(text(&first).contains("Cursor (Grok Build) is connected."));
        assert!(home.skill().exists());
        let written = fs::read_to_string(home.cursor_file()).unwrap();
        let servers: serde_json::Value = serde_json::from_str(&written).unwrap();
        let server = &servers["mcpServers"]["nitling"];
        let program = Path::new(server["command"].as_str().unwrap());
        assert_eq!(program, home.installed());
        assert_eq!(server["args"], serde_json::json!(["mcp"]));

        let second = home.setup(PROGRAM.as_ref());
        assert!(text(&second).contains("Cursor (Grok Build) was connected already."));
        assert_eq!(fs::read_to_string(home.cursor_file()).unwrap(), written);
        assert_eq!(home.asked(command), "", "Cursor's command was started");
    }
}

#[test]
fn copilot_is_connected_once_and_gets_the_skill() {
    let home = Home::new("setup-copilot").with_copilot("GitHub Copilot CLI 1.0.129.", 0);
    let first = home.setup(PROGRAM.as_ref());
    assert!(first.status.success(), "{}", text(&first));
    assert!(text(&first).contains("Copilot CLI is connected."));
    assert!(home.skill().exists());
    let written = fs::read_to_string(home.copilot_file()).unwrap();
    let servers: serde_json::Value = serde_json::from_str(&written).unwrap();
    let command = servers["mcpServers"]["nitling"]["command"].as_str();
    assert_eq!(Path::new(command.unwrap()), home.installed());

    let second = home.setup(PROGRAM.as_ref());
    assert!(text(&second).contains("Copilot CLI was connected already."));
    assert_eq!(fs::read_to_string(home.copilot_file()).unwrap(), written);
}

#[test]
fn both_agents_of_google_are_connected_once_and_get_the_skill() {
    for (command, name, file) in [
        ("agy", "Antigravity CLI", ".gemini/config/mcp_config.json"),
        ("gemini", "Gemini CLI", ".gemini/settings.json"),
    ] {
        let home = Home::new(&format!("setup-{command}")).with(command, true);
        let first = home.setup(PROGRAM.as_ref());
        assert!(first.status.success(), "{}", text(&first));
        assert!(text(&first).contains(&format!("{name} is connected.")));
        assert!(home.skill().exists());
        let written = fs::read_to_string(home.folder.join(file)).unwrap();
        let servers: serde_json::Value = serde_json::from_str(&written).unwrap();
        let program = servers["mcpServers"]["nitling"]["command"].as_str();
        assert_eq!(Path::new(program.unwrap()), home.installed());

        let second = home.setup(PROGRAM.as_ref());
        assert!(text(&second).contains(&format!("{name} was connected already.")));
        let after = fs::read_to_string(home.folder.join(file)).unwrap();
        assert_eq!(after, written);
        assert_eq!(home.asked(command), "", "{command} was started");
    }
}

/// The first one is from VS Code and offers to install the real one. The second one is from AWS.
#[test]
fn another_program_with_the_name_copilot_is_not_an_agent() {
    for (says, code) in [
        ("GitHub Copilot CLI was not found.", 127),
        ("copilot version: v1.34.1", 0),
    ] {
        let home = Home::new("setup-other-copilot").with_copilot(says, code);
        fs::create_dir_all(home.folder.join(".copilot")).unwrap();
        let output = home.setup(PROGRAM.as_ref());
        assert!(output.status.success(), "{}", text(&output));
        assert!(text(&output).contains("No agent was found"));
        assert!(!home.copilot_file().exists());
        assert!(!home.skill().exists());
    }
}

#[test]
fn everything_else_in_the_file_of_cursor_stays_as_it_is() {
    let whole = "{\r\n\t\"z\": 1.0,\r\n\t\"mcpServers\": {\r\n\t\t\"b\": {\"url\":\"x\"},\r\n\t\t\"a\": {}\r\n\t},\r\n\t\"c\": []\r\n}";
    for (before, start) in [
        (whole, "{\r\n\t\"z\": 1.0,\r\n\t\"mcpServers\": {\r\n\t\t"),
        (r#"{"b":"mcpServers {","a":{"mcpServers":{}}}"#, "{"),
        ("{ \"mcpServers\": {} }", "{ \"mcpServers\": {"),
        ("{}", "{"),
    ] {
        let home = Home::new("setup-cursor-others")
            .with("cursor", true)
            .with_cursor_file(before);
        let output = home.setup(PROGRAM.as_ref());
        assert!(output.status.success(), "{}", text(&output));
        let after = fs::read_to_string(home.cursor_file()).unwrap();
        assert!(after.starts_with(start), "{after}");
        assert!(after.ends_with(&before[start.len()..]), "{after}");

        let mut expected: serde_json::Value = serde_json::from_str(before).unwrap();
        let now: serde_json::Value = serde_json::from_str(&after).unwrap();
        let server = now["mcpServers"]["nitling"].clone();
        assert!(server["command"].is_string(), "{after}");
        expected["mcpServers"]["nitling"] = server;
        assert_eq!(now, expected);
        let folder = home.cursor_file().parent().unwrap().to_owned();
        assert_eq!(fs::read_dir(folder).unwrap().count(), 1, "leftovers");
    }
}

#[test]
fn a_file_of_cursor_that_setup_does_not_understand_is_never_changed() {
    for before in [
        "{\n  // mine\n  \"mcpServers\": {}\n}",
        "{ \"mcpServers\": {",
        "{ \"mcpServers\": [] }",
        "{ \"mcpServers\": null }",
        "[]",
    ] {
        let home = Home::new("setup-cursor-unclear")
            .with("cursor", true)
            .with_cursor_file(before);
        let output = home.setup(PROGRAM.as_ref());
        assert!(!output.status.success(), "{}", text(&output));
        assert_eq!(fs::read_to_string(home.cursor_file()).unwrap(), before);
        let problem = String::from_utf8(output.stderr).unwrap();
        let program = home.installed().to_string_lossy().replace('\\', "/");
        assert!(problem.contains(".cursor/mcp.json"), "{problem}");
        let line =
            format!(r#""nitling": {{ "type": "stdio", "command": "{program}", "args": ["mcp"] }}"#);
        assert!(problem.contains(&line), "{problem}");

        let added = "{ // mine\n \"mcpServers\": { \"nitling\": { \"command\": \"mine\" } } }";
        let home = home.with_cursor_file(added);
        let output = home.setup(PROGRAM.as_ref());
        assert!(output.status.success(), "{}", text(&output));
        assert!(text(&output).contains("seems to be connected already"));
        assert_eq!(fs::read_to_string(home.cursor_file()).unwrap(), added);
    }
}

/// People who keep their settings in a repo have a link here. The keys of other servers stay hidden from other users.
#[cfg(unix)]
#[test]
fn a_linked_file_of_cursor_stays_a_link_and_private() {
    use std::os::unix::fs::{PermissionsExt, symlink};

    let home = Home::new("setup-cursor-link")
        .with("cursor", true)
        .with_cursor_file("");
    let mine = home.folder.join("mine.json");
    fs::write(&mine, "{}").unwrap();
    fs::set_permissions(&mine, fs::Permissions::from_mode(0o600)).unwrap();
    fs::remove_file(home.cursor_file()).unwrap();
    symlink(&mine, home.cursor_file()).unwrap();
    home.setup(PROGRAM.as_ref());
    assert!(home.cursor_file().is_symlink());
    assert!(fs::read_to_string(&mine).unwrap().contains("nitling"));
    assert_eq!(
        fs::metadata(&mine).unwrap().permissions().mode() & 0o777,
        0o600
    );

    fs::remove_file(&mine).unwrap();
    let output = home.setup(PROGRAM.as_ref());
    assert!(!output.status.success(), "{}", text(&output));
    assert!(home.cursor_file().is_symlink());
}

#[test]
fn only_our_own_skill_is_replaced() {
    let home = Home::new("setup-skill").with("codex", true);
    home.setup(PROGRAM.as_ref());
    let ours = fs::read_to_string(home.skill()).unwrap();
    assert!(ours.contains("name: nitling-review"), "{ours}");

    fs::write(home.skill(), ours.replace("Nothing yet", "Old text")).unwrap();
    home.setup(PROGRAM.as_ref());
    assert_eq!(fs::read_to_string(home.skill()).unwrap(), ours);

    fs::write(home.skill(), "mine").unwrap();
    let output = text(&home.setup(PROGRAM.as_ref()));
    assert!(output.contains("isn't from setup"), "{output}");
    assert_eq!(fs::read_to_string(home.skill()).unwrap(), "mine");
    let folder = home.skill().parent().unwrap().to_owned();
    assert_eq!(fs::read_dir(folder).unwrap().count(), 1, "leftovers");
}

#[test]
fn with_every_agent_setup_says_once_what_to_do() {
    let home = Home::new("setup-all")
        .with("claude", true)
        .with("codex", true)
        .with("cursor", true)
        .with_copilot("GitHub Copilot CLI 1.0.129.", 0)
        .with("agy", true)
        .with("gemini", true);
    let output = text(&home.setup(PROGRAM.as_ref()));
    let lines: Vec<&str> = output.lines().collect();
    assert_eq!(
        lines[1..7],
        [
            "The Claude Code plugin is installed.",
            "Codex is connected.",
            "Cursor (Grok Build) is connected.",
            "Copilot CLI is connected.",
            "Antigravity CLI is connected.",
            "Gemini CLI is connected.",
        ]
    );
    for once in ["review skill", "I want to review this", "Check my review"] {
        assert_eq!(output.matches(once).count(), 1, "{output}");
    }
}

#[test]
fn an_agent_that_fails_does_not_stop_the_others() {
    for (works, fails) in [("claude", "codex"), ("codex", "claude")] {
        let home = Home::new("setup-one-fails")
            .with(works, true)
            .with(fails, false);
        let output = home.setup(PROGRAM.as_ref());
        assert!(!output.status.success());
        let problem = String::from_utf8(output.stderr).unwrap();
        assert!(problem.contains(&format!("No {fails} today")), "{problem}");
        let asked = home.asked(works);
        assert!(asked.contains("mcp add") || asked.contains("plugin install"));
    }
}

#[test]
fn the_program_is_installed_when_there_is_no_agent_or_it_fails() {
    let missing = Home::new("setup-no-agent");
    fs::create_dir_all(missing.folder.join(".codex")).unwrap();
    fs::create_dir_all(missing.folder.join(".cursor")).unwrap();
    fs::create_dir_all(missing.folder.join(".gemini")).unwrap();
    let output = missing.setup(PROGRAM.as_ref());
    assert!(output.status.success(), "{}", text(&output));
    assert!(text(&output).contains("No agent was found"));
    assert!(missing.installed().exists());
    assert!(!missing.skill().exists());
    assert!(!missing.cursor_file().exists());
    let gemini = fs::read_dir(missing.folder.join(".gemini")).unwrap();
    assert_eq!(gemini.count(), 0);

    let broken = Home::new("setup-broken-claude").with("claude", false);
    let output = broken.setup(PROGRAM.as_ref());
    assert!(!output.status.success());
    assert!(text(&output).contains("No claude today"));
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
