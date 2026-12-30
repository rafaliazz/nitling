//! `nitling setup`: copies this program to a folder where it can stay, and connects Claude Code to that copy.
//! It downloads nothing, needs no administrator, and doesn't touch the comments.

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

use serde_json::json;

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

/// What happened with Claude Code.
enum Plugin {
    Installed,
    AddedByHand,
    NoClaudeCode,
}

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
    match connect_claude_code(&folder)? {
        Plugin::Installed => print_line(
            "The Claude Code plugin is installed. Start a new session, let it make something on a branch, \
             and say: \"I want to review this.\"",
        ),
        Plugin::AddedByHand => print_line(
            "You added Nitling to Claude Code yourself before. It still uses the program that you named there, and \
             the plugin isn't installed. To use the plugin and this program, run this and then setup again:\n  claude mcp remove --scope user nitling",
        ),
        Plugin::NoClaudeCode => print_line(
            "Claude Code wasn't found, so its plugin isn't installed. When you have it, run setup again.",
        ),
    }
    if is_changed && start::is_running(port) {
        print_line(&format!(
            "The page that runs now is still the one from before. Stop it when you are ready, and the next review \
             starts the new one:\n  {command} stop"
        ));
    }
    print_line(&format!(
        "\nAnother agent? This is the command of the MCP server:\n  {command} mcp\nWhere to put it: {HOW_TO_CONNECT}"
    ));
    Ok(())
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

    let mut unfinished = File::create(&new)?;
    unfinished.write_all(contents)?;
    unfinished.sync_all()?;
    drop(unfinished);
    if let Some(permissions) = permissions {
        fs::set_permissions(&new, permissions)?;
    }
    if fs::rename(&new, file).is_ok() {
        return Ok(());
    }
    fs::rename(file, &old)?;
    fs::rename(&new, file).inspect_err(|_| {
        let _ = fs::rename(&old, file);
    })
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
fn connect_claude_code(folder: &Path) -> Result<Plugin, String> {
    let Some(added_by_hand) = claude(folder, &["mcp", "get", "nitling"])? else {
        return Ok(Plugin::NoClaudeCode);
    };
    if added_by_hand.status.success() {
        return Ok(Plugin::AddedByHand);
    }
    let marketplace = plugin_folder(folder);
    let marketplace = marketplace.to_string_lossy();
    // The second one also works when the plugin is installed already, also from another folder.
    for arguments in [
        ["plugin", "marketplace", "add", &marketplace].as_slice(),
        &["plugin", "install", PLUGIN],
    ] {
        let output = claude(folder, arguments)?.ok_or("Claude Code is gone.")?;
        if !output.status.success() {
            let said = [output.stderr, output.stdout].concat();
            return Err(format!(
                "Nitling is installed, but its plugin for Claude Code isn't. Claude Code says:\n{}\n\
                 Try to update Claude Code, and run setup again.",
                String::from_utf8_lossy(&said).trim()
            ));
        }
    }
    Ok(Plugin::Installed)
}

/// Runs Claude Code and waits for it. Gives nothing when it isn't on this computer.
/// It runs in our own folder, so that nothing in a repo has a say in it.
fn claude(folder: &Path, arguments: &[&str]) -> Result<Option<Output>, String> {
    // Installed with npm on Windows, it is a `.cmd` file.
    for name in ["claude", "claude.cmd"] {
        let mut command = Command::new(name);
        command
            .args(arguments)
            .current_dir(folder)
            .stdin(Stdio::null());
        match platform::without_window(&mut command).output() {
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("Can't start Claude Code: {error}")),
            Ok(output) => return Ok(Some(output)),
        }
    }
    Ok(None)
}
