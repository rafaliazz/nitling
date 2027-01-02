//! `nitling setup`: copies this program to a folder where it can stay, and connects the agents it finds to that copy.
//! It downloads nothing, needs no administrator, and doesn't touch the comments.
//! Every agent has one function, and `run` has the list of them.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

use serde_json::value::RawValue;
use serde_json::{Value, json};

use crate::server::start;
use crate::storage::random;
use crate::{platform, print_line};

const PLUGIN: &str = "nitling@nitling-local";
const HOW_TO_CONNECT: &str =
    "https://github.com/rafaliazz/nitling/blob/main/docs/connect-an-agent.md";
const UNUSED: &str = "unused-";

/// The files of the Claude Code plugin that are the same for everybody.
const PLUGIN_FILES: [(&str, &str); 3] = [
    (
        ".claude-plugin/marketplace.json",
        include_str!("../integrations/claude-code/.claude-plugin/marketplace.json"),
    ),
    (
        "nitling/.claude-plugin/plugin.json",
        include_str!("../integrations/claude-code/nitling/.claude-plugin/plugin.json"),
    ),
    (
        "nitling/skills/review/SKILL.md",
        include_str!("../integrations/claude-code/nitling/skills/review/SKILL.md"),
    ),
];

/// The skill for agents that read `~/.agents/skills` and don't wake up by themselves. Claude Code has its own.
const SKILL: &str = include_str!("../integrations/agents/nitling-review/SKILL.md");
const SKILL_FILE: &str = ".agents/skills/nitling-review/SKILL.md";
const FROM_SETUP: &str = "<!-- From `nitling setup`.";

/// What happened with one agent: what to tell the user, or nothing if the agent isn't on this computer.
type Connection = Result<Option<String>, String>;

/// Installs or updates Nitling for this user, and says what it did. Running it again is safe.
pub fn run(port: u16) -> Result<(), String> {
    let folder = platform::program_folder().ok_or(format!(
        "{} is not set, so there is no folder to install in.",
        platform::HOME_VARIABLE
    ))?;
    let program = folder.join(format!("nitling{}", std::env::consts::EXE_SUFFIX));
    let was_there = program.exists();
    let is_changed = install(&folder, &program)
        .map_err(|error| format!("Can't install in {}: {error}", folder.display()))?;

    let version = env!("CARGO_PKG_VERSION");
    let shown = platform::with_slashes(&program.to_string_lossy());
    print_line(&match (was_there, is_changed) {
        (false, _) => format!("Nitling {version} is installed: {shown}"),
        (true, true) => format!("Nitling is now version {version}: {shown}"),
        (true, false) => format!("Nitling {version} was already installed: {shown}"),
    });

    let command = match shown.contains(' ') {
        true => format!("\"{shown}\""),
        false => shown,
    };
    let with_own_skill = [connect_claude_code(&folder)];
    let with_shared_skill = [
        connect_codex(&folder, &program),
        connect_cursor(&program),
        connect_copilot(&folder, &program),
        connect_antigravity(&program),
        connect_gemini(&program),
    ];
    let is_found = |agent: &Connection| !matches!(agent, Ok(None));
    if !with_own_skill
        .iter()
        .chain(&with_shared_skill)
        .any(is_found)
    {
        print_line(
            "No agent was found that setup can connect: Claude Code, Codex, Cursor (Grok Build), Copilot CLI, \
             Antigravity CLI or Gemini CLI. When you have one, run setup again.",
        );
    }
    let skill = match with_shared_skill.iter().any(is_found) {
        true => write_skill(),
        false => Ok(None),
    };
    let is_ready = |agent: &Connection| matches!(agent, Ok(Some(_)));
    let can_stop_waiting = with_shared_skill.iter().any(is_ready);
    let can_review = can_stop_waiting || with_own_skill.iter().any(is_ready);
    let mut problems = Vec::new();
    for result in with_own_skill
        .into_iter()
        .chain(with_shared_skill)
        .chain([skill])
    {
        match result {
            Ok(text) => text.iter().for_each(|text| print_line(text)),
            Err(problem) => problems.push(problem),
        }
    }
    if is_changed && start::is_running(port) {
        print_line(&format!(
            "The page that runs now is still the one from before. Stop it when you are ready, and the next review \
             starts the new one:\n  {command} stop"
        ));
    }
    if can_review {
        print_line(
            "\nStart a new session, let it make something on a branch, and say: \"I want to review this.\"",
        );
    }
    if can_stop_waiting {
        print_line("If it stops waiting for your comments, say: \"Check my review.\"");
    }
    print_line(&format!(
        "\nAnother agent? This is the command of the MCP server:\n  {command} mcp\nWhere to put it: {HOW_TO_CONNECT}"
    ));
    match problems.is_empty() {
        true => Ok(()),
        false => Err(format!(
            "\nNitling is installed, but not everything worked.\n{}",
            problems.join("\n")
        )),
    }
}

/// Puts the program and the plugin in the folder. Says if the program is another one than before.
fn install(folder: &Path, program: &Path) -> io::Result<bool> {
    let this_program = platform::own_program()?;
    let contents = fs::read(&this_program)?;
    let is_changed = fs::read(program).ok().as_ref() != Some(&contents);
    if is_changed {
        let permissions = fs::metadata(&this_program)?.permissions();
        replace(folder, program, &contents, Some(permissions))?;
    }

    let plugin = plugin_folder(folder);
    for (name, contents) in PLUGIN_FILES {
        replace(folder, &plugin.join(name), contents.as_bytes(), None)?;
    }
    // The full path, because nobody has to have Nitling on the PATH.
    let command = platform::with_slashes(&program.to_string_lossy());
    let server = json!({ "mcpServers": { "nitling": { "command": command, "args": ["mcp"] } } });
    let server = serde_json::to_vec_pretty(&server)?;
    replace(folder, &plugin.join("nitling/.mcp.json"), &server, None)?;

    remove_unused(folder);
    Ok(is_changed)
}

/// Where Claude Code reads the plugin from.
fn plugin_folder(folder: &Path) -> PathBuf {
    folder.join("claude-code")
}

/// Writes a whole new file first and then puts it in the place of the old one, so an error leaves the old one working.
/// Windows doesn't replace a program that runs, but it can get another name. What runs then goes on as it was.
fn replace(
    folder: &Path,
    file: &Path,
    contents: &[u8],
    permissions: Option<fs::Permissions>,
) -> io::Result<()> {
    fs::create_dir_all(file.parent().unwrap_or(folder))?;
    let unused = || random::hex(8).map(|name| folder.join(format!("{UNUSED}{name}")));
    let new = unused().map_err(io::Error::other)?;
    let old = unused().map_err(io::Error::other)?;

    write_new(&new, contents, permissions)?;
    if fs::rename(&new, file).is_ok() {
        return Ok(());
    }
    fs::rename(file, &old)?;
    fs::rename(&new, file).inspect_err(|_| {
        let _ = fs::rename(&old, file);
    })
}

/// Writes a whole file and waits until it is really on the disk. The permissions come first, because the contents can be
/// secret.
fn write_new(file: &Path, contents: &[u8], permissions: Option<fs::Permissions>) -> io::Result<()> {
    let mut unfinished = File::create(file)?;
    if let Some(permissions) = permissions {
        fs::set_permissions(file, permissions)?;
    }
    unfinished.write_all(contents)?;
    unfinished.sync_all()
}

/// Clears away old programs. One that still runs can't be removed on Windows, so that is for the next time.
fn remove_unused(folder: &Path) {
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().starts_with(UNUSED) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Installs the plugin in Claude Code, or finds that it is there already.
/// A server that the user added stays as it is: with the plugin there would be two.
fn connect_claude_code(folder: &Path) -> Connection {
    let claude = |arguments: &[&str]| ask("claude", folder, arguments);
    let Some(added_by_hand) = claude(&["mcp", "get", "nitling"])? else {
        return Ok(None);
    };
    if added_by_hand.status.success() {
        return Ok(Some(
            "You added Nitling to Claude Code yourself before. It still uses the program that you named there, and \
             the plugin isn't installed. To use the plugin and this program, run this and then setup again:\n  \
             claude mcp remove --scope user nitling"
                .to_string(),
        ));
    }
    let marketplace = plugin_folder(folder);
    let marketplace = marketplace.to_string_lossy();
    // The second one also works when the plugin is installed already, also from another folder.
    for arguments in [
        ["plugin", "marketplace", "add", &marketplace].as_slice(),
        &["plugin", "install", PLUGIN],
    ] {
        let output = claude(arguments)?.ok_or("Claude Code is gone.")?;
        if !output.status.success() {
            return Err(refused("Claude Code", output));
        }
    }
    Ok(Some("The Claude Code plugin is installed.".to_string()))
}

/// Adds the MCP server to Codex, or finds that it is there already.
/// A server with another program is from the user and stays as it is.
fn connect_codex(folder: &Path, program: &Path) -> Connection {
    let codex = |arguments: &[&str]| ask("codex", folder, arguments);
    let Some(there_already) = codex(&["mcp", "get", "nitling", "--json"])? else {
        return Ok(None);
    };
    if there_already.status.success() {
        let server: Value = serde_json::from_slice(&there_already.stdout).unwrap_or_default();
        let command = server["transport"]["command"].as_str().unwrap_or_default();
        let text = match is_same_file(command.as_ref(), program) {
            true => "Codex was connected already.",
            false => {
                "You added Nitling to Codex yourself before. Codex still uses what you named there. To use this \
                 program, run this and then setup again:\n  codex mcp remove nitling"
            }
        };
        return Ok(Some(text.to_string()));
    }
    let command = platform::with_slashes(&program.to_string_lossy());
    let output =
        codex(&["mcp", "add", "nitling", "--", &command, "mcp"])?.ok_or("Codex is gone.")?;
    if !output.status.success() {
        return Err(refused("Codex", output));
    }
    Ok(Some("Codex is connected.".to_string()))
}

/// Adds the MCP server to Cursor, which is called Grok Build since November 2026.
/// The app and both of its terminal programs, `cursor-agent` and `grok`, read the same file, but none of them has a
/// command that writes it: `cursor --add-mcp` and `grok mcp add` write to other files, for one of the three.
/// The commands aren't started to find them: some ask questions or install something.
fn connect_cursor(program: &Path) -> Connection {
    if !["cursor", "grok-build", "cursor-agent", "grok"]
        .into_iter()
        .any(is_on_path)
    {
        return Ok(None);
    }
    add_to_file(
        "Cursor (Grok Build)",
        &in_home(".cursor/mcp.json")?,
        program,
    )
}

/// Adds the MCP server to Copilot CLI, in the file that VS Code reads too.
/// `copilot mcp add` isn't used: it writes the whole file again, without the comments and the keys that it doesn't know.
/// The command has to say who it is. VS Code has a `copilot` too, which only offers to install the real one, and AWS has
/// another program with this name.
fn connect_copilot(folder: &Path, program: &Path) -> Connection {
    let is_real = |answer: Output| {
        answer.status.success()
            && String::from_utf8_lossy(&answer.stdout).contains("GitHub Copilot CLI")
    };
    if !ask("copilot", folder, &["--version"])?.is_some_and(is_real) {
        return Ok(None);
    }
    let own_folder = std::env::var_os("COPILOT_HOME").filter(|folder| !folder.is_empty());
    let file = match own_folder {
        Some(own_folder) => Path::new(&own_folder).join("mcp-config.json"),
        None => in_home(".copilot/mcp-config.json")?,
    };
    add_to_file("Copilot CLI", &file, program)
}

/// Adds the MCP server to Antigravity CLI, which took the place of Gemini CLI for personal accounts in June 2026.
/// `agy mcp add` isn't used: it writes the whole file again in another order, without the comments.
fn connect_antigravity(program: &Path) -> Connection {
    if !is_on_path("agy") {
        return Ok(None);
    }
    let file = in_home(".gemini/config/mcp_config.json")?;
    add_to_file("Antigravity CLI", &file, program)
}

/// Adds the MCP server to Gemini CLI, which goes on for companies and for paid keys.
/// `gemini mcp add` isn't used: it gives the file another layout, and replaces a server that the user added.
fn connect_gemini(program: &Path) -> Connection {
    if !is_on_path("gemini") {
        return Ok(None);
    }
    // This one is the folder above `.gemini`.
    let own_home = std::env::var_os("GEMINI_CLI_HOME").filter(|folder| !folder.is_empty());
    let file = match own_home {
        Some(own_home) => Path::new(&own_home).join(".gemini/settings.json"),
        None => in_home(".gemini/settings.json")?,
    };
    add_to_file("Gemini CLI", &file, program)
}

/// Adds the server to the `mcpServers` in the JSON file of an agent, or finds that it is there already.
/// A server with another program is from the user and stays, like everything else in the file. A file that isn't plain
/// JSON isn't changed.
fn add_to_file(agent: &str, file: &Path, program: &Path) -> Connection {
    let command = json!(platform::with_slashes(&program.to_string_lossy()));
    let server = format!(r#"{{ "type": "stdio", "command": {command}, "args": ["mcp"] }}"#);
    let shown = platform::with_slashes(&file.to_string_lossy());
    let by_hand = |reason: String| {
        format!(
            "{agent} isn't connected. Setup didn't change {shown}: {reason}\nAdd this to \"mcpServers\" in that file \
             yourself:\n  \"nitling\": {server}"
        )
    };
    // The file can be a link to another one, and has to stay a link.
    let real = fs::canonicalize(file).unwrap_or(file.to_owned());
    let before = match fs::read_to_string(&real) {
        Err(error) if error.kind() == io::ErrorKind::NotFound && !file.is_symlink() => {
            String::new()
        }
        before => before.map_err(|error| by_hand(error.to_string()))?,
    };
    let known: Value = serde_json::from_str(&before).unwrap_or_default();
    if let Some(there_already) = known.get("mcpServers").and_then(|all| all.get("nitling")) {
        let command = there_already["command"].as_str().unwrap_or_default();
        return Ok(Some(match is_same_file(command.as_ref(), program) {
            true => format!("{agent} was connected already."),
            false => format!(
                "You added Nitling to {agent} yourself before. It still uses what you named there. To use this \
                 program, take \"nitling\" out of {shown} and run setup again."
            ),
        }));
    }
    // Some agents allow comments in this file, and then only its text says something.
    if known.is_null() && before.contains("\"nitling\"") {
        return Ok(Some(format!(
            "{agent} seems to be connected already, but setup can't read all of {shown}. Look if \"nitling\" is like this \
             there:\n  \"nitling\": {server}"
        )));
    }
    let after = with_server(&before, &server).map_err(by_hand)?;

    let folder = real.parent().unwrap_or(&real);
    let permissions = fs::metadata(&real).map(|file| file.permissions()).ok();
    let name = random::hex(8).map_err(|error| by_hand(error.to_string()))?;
    let new = folder.join(format!("{UNUSED}{name}"));
    fs::create_dir_all(folder)
        .and_then(|()| write_new(&new, after.as_bytes(), permissions))
        .and_then(|()| fs::rename(&new, &real))
        .map_err(|error| {
            let _ = fs::remove_file(&new);
            by_hand(error.to_string())
        })?;
    Ok(Some(format!("{agent} is connected.")))
}

/// The same JSON with our server as the first one. It is put in the text itself, so all the rest keeps its order and its
/// layout.
fn with_server(json: &str, server: &str) -> Result<String, String> {
    let server = format!("\"nitling\": {server}");
    if json.trim().is_empty() {
        return Ok(format!(
            "{{\n  \"mcpServers\": {{\n    {server}\n  }}\n}}\n"
        ));
    }
    let parts: HashMap<String, &RawValue> = serde_json::from_str(json)
        .map_err(|error| format!("it isn't plain JSON like it should be ({error})."))?;
    let (object, new) = match parts.get("mcpServers").map(|servers| servers.get()) {
        Some(servers) if servers.starts_with('{') => (servers, server),
        Some(_) => return Err("its \"mcpServers\" isn't a list with names.".to_string()),
        None => (json.trim_start(), format!("\"mcpServers\": {{ {server} }}")),
    };
    let after_bracket = object.as_ptr() as usize - json.as_ptr() as usize + 1;
    let (start, end) = json.split_at(after_bracket);
    let rest = end.trim_start();
    let space = &end[..end.len() - rest.len()];
    let comma = if rest.starts_with('}') { "" } else { "," };
    Ok(format!("{start}{space}{new}{comma}{space}{rest}"))
}

/// Says if a folder on the PATH has this command. On Windows it can be a program or a `.cmd` file.
fn is_on_path(command: &str) -> bool {
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .filter(|folder| folder.is_absolute())
        .any(|folder| {
            ["", ".exe", ".cmd"]
                .iter()
                .any(|ending| folder.join(format!("{command}{ending}")).is_file())
        })
}

/// A file in the home folder of the user.
fn in_home(name: &str) -> Result<PathBuf, String> {
    std::env::home_dir()
        .filter(|home| home.is_absolute())
        .map(|home| home.join(name))
        .ok_or(format!("There is no home folder to put {name} in."))
}

/// Says if two paths are the same file, however they are written.
fn is_same_file(one: &Path, other: &Path) -> bool {
    matches!((fs::canonicalize(one), fs::canonicalize(other)), (Ok(one), Ok(other)) if one == other)
}

/// Puts the skill in the home folder, where several agents read it. Says so when it is new or changed.
/// A file there that isn't ours stays as it is.
fn write_skill() -> Connection {
    let file = in_home(SKILL_FILE)?;
    let shown = platform::with_slashes(&file.to_string_lossy());
    match fs::read(&file) {
        Ok(before) if before == SKILL.as_bytes() => return Ok(None),
        Ok(before) if !String::from_utf8_lossy(&before).contains(FROM_SETUP) => {
            return Ok(Some(format!(
                "The review skill isn't installed, because this file isn't from setup: {shown}"
            )));
        }
        _ => {}
    }
    // Its own folder, because a file can't be renamed to another disk.
    replace(
        file.parent().unwrap_or(&file),
        &file,
        SKILL.as_bytes(),
        None,
    )
    .map_err(|error| format!("Can't write the review skill {shown}: {error}"))?;
    Ok(Some(format!("The review skill is here: {shown}")))
}

/// What to tell when an agent doesn't do what setup asked.
fn refused(agent: &str, output: Output) -> String {
    let said = [output.stderr, output.stdout].concat();
    format!(
        "{agent} isn't connected. {agent} says:\n{}\nFix that or update {agent}, and run setup again.",
        String::from_utf8_lossy(&said).trim()
    )
}

/// Runs the command of an agent and waits for it. Gives nothing when it isn't on this computer.
/// It runs in our own folder, so that nothing in a repo has a say in it.
fn ask(agent: &str, folder: &Path, arguments: &[&str]) -> Result<Option<Output>, String> {
    // Installed with npm on Windows, it is a `.cmd` file.
    for name in [agent.to_string(), format!("{agent}.cmd")] {
        let mut command = Command::new(&name);
        command
            .args(arguments)
            .current_dir(folder)
            .stdin(Stdio::null());
        match platform::without_window(&mut command).output() {
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("Can't start {agent}: {error}")),
            Ok(output) => return Ok(Some(output)),
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What both skills have to say the same: all steps but the ones about the folder and waiting.
    fn shared_part(skill: &str) -> Vec<&str> {
        let mut step = "";
        skill
            .lines()
            .skip_while(|line| !line.starts_with("# "))
            .filter(|line| {
                if !line.starts_with(' ') {
                    step = line.get(..3).unwrap_or_default();
                }
                !["2. ", "4. ", "6. "].contains(&step)
            })
            .collect()
    }

    #[test]
    fn both_skills_say_the_same_about_comments() {
        let claude_code = shared_part(PLUGIN_FILES[2].1);
        assert!(claude_code.len() > 10);
        assert_eq!(claude_code, shared_part(SKILL));
        assert!(SKILL.contains(FROM_SETUP));
        assert!(!SKILL.contains("Bash"));
    }
}
