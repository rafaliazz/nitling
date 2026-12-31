//! The `nitling` command: reads what you typed and calls the right part.

mod agent;
mod branches;
mod git;
mod platform;
mod review;
mod server;
mod setup;
mod storage;

use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use agent::{Proposal, Session, Waiter};
use platform::HOME_VARIABLE;
use review::listener::Listener;
use server::start;

const DEFAULT_PORT: u16 = 26400;

const USAGE: &str = "Usage:
  nitling setup
  nitling serve
  nitling stop
  nitling add <worktree> [--base <ref>] [--title <title>]
  nitling wait [--json] [--as <name>] <id>...
  nitling reply <comment-id> [--done]
  nitling note <id> [--file <path> --line <n> or <n>-<m>]
  nitling remove <id>
  nitling mcp
  nitling --version
  nitling --help
Put --data-dir <folder> before the command to use another data folder.";

/// Finds the data folder and runs the command. Nitling uses `start` and `--by-itself` itself.
fn main() -> ExitCode {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let arguments: Vec<&str> = arguments.iter().map(String::as_str).collect();

    let (data_dir, arguments) = match arguments.as_slice() {
        ["--data-dir", folder, rest @ ..] => (absolute(folder.as_ref()), rest),
        all => (data_dir(), all),
    };

    if arguments.iter().any(|word| ["--help", "-h"].contains(word)) {
        print_line(USAGE);
        return ExitCode::SUCCESS;
    }

    let result = match arguments {
        ["serve"] => data_dir.and_then(|folder| serve(folder, None)),
        ["serve", "--by-itself", id] => {
            platform::close_inherited_files();
            return match data_dir.and_then(|folder| serve(folder, Some(id))) {
                Ok(()) => ExitCode::SUCCESS,
                Err(_) => ExitCode::FAILURE,
            };
        }
        ["start", id] => data_dir.and_then(|folder| start::page(port()?, &folder, id)),
        ["mcp"] => data_dir.and_then(|folder| agent::mcp::run(&folder)),
        ["--version"] => {
            print_line(concat!("nitling ", env!("CARGO_PKG_VERSION")));
            Ok(())
        }
        ["setup"] => port().and_then(setup::run),
        ["stop"] => port().and_then(start::stop),
        ["add", worktree, options @ ..] => {
            data_dir.and_then(|folder| add(&folder, Path::new(worktree), options))
        }
        ["wait", options @ ..] => data_dir.and_then(|folder| wait(&folder, options)),
        ["reply", thread] | ["reply", thread, "--done"] | ["reply", "--done", thread] => {
            data_dir.and_then(|folder| reply(&folder, thread, arguments.len() == 3))
        }
        ["note", id] => data_dir.and_then(|folder| note(&folder, id, None)),
        ["note", id, "--file", path, "--line", lines] => {
            data_dir.and_then(|folder| note(&folder, id, Some((path, lines))))
        }
        ["remove", id] => data_dir.and_then(|folder| branches::remove(&folder, id)),
        _ => Err(USAGE.to_string()),
    };

    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}

/// Runs the page until it is stopped.
fn serve(data_dir: PathBuf, started_for: Option<&str>) -> Result<(), String> {
    server::run(port()?, data_dir, started_for)
}

/// Puts a branch on the page, and starts the page if needed.
/// The port is checked first, so nothing is stored when another program has it.
fn add(data_dir: &Path, worktree: &Path, options: &[&str]) -> Result<(), String> {
    let (mut base, mut title) = (None, None);
    for option in options.chunks(2) {
        match option {
            ["--base", value] => base = Some(*value),
            ["--title", value] => title = Some(*value),
            _ => return Err(USAGE.to_string()),
        }
    }
    start::check(port()?, data_dir)?;
    let Proposal {
        branch,
        base_reason,
    } = agent::put_on_page(data_dir, worktree, base, title)?;
    print_line(&branch.id);
    print_line(&format!("Compared with {}, {base_reason}.", branch.base));
    start::page(port()?, data_dir, &branch.id)?;
    print_line("It's on the review page now.");
    Ok(())
}

/// Prints a line. It doesn't matter if nobody reads it.
fn print_line(text: &str) {
    let _ = writeln!(io::stdout(), "{text}");
}

/// Answers a comment for the agent.
fn reply(data_dir: &Path, thread: &str, done: bool) -> Result<(), String> {
    agent::reply(data_dir, thread, agent::read_text()?, done)
}

/// Adds a note for the agent and prints its id.
fn note(data_dir: &Path, id: &str, file_and_lines: Option<(&str, &str)>) -> Result<(), String> {
    let text = agent::read_text()?;
    print_line(&agent::note(data_dir, id, file_and_lines, text)?);
    Ok(())
}

/// Waits for comments and prints them. It ends when there are some.
fn wait(data_dir: &Path, options: &[&str]) -> Result<(), String> {
    let (mut as_json, mut name, mut ids) = (false, None, Vec::new());
    let mut options = options.iter();
    while let Some(option) = options.next() {
        match *option {
            "--json" => as_json = true,
            "--as" => name = Some(*options.next().ok_or(USAGE)?),
            flag if flag.starts_with("--") => return Err(USAGE.to_string()),
            id => ids.push(id),
        }
    }
    if ids.is_empty() {
        return Err(USAGE.to_string());
    }
    let mut output = platform::open_output()?;
    Waiter::new(data_dir, &ids, as_json, Listener::from_command_line(name))
        .stopping_with(Session::that_started_this())
        .run(&mut output)
}

/// The port of the page. Another one lets you run a second Nitling.
fn port() -> Result<u16, String> {
    let Some(port) = std::env::var_os("NITLING_PORT") else {
        return Ok(DEFAULT_PORT);
    };
    port.to_str()
        .and_then(|port| port.parse().ok())
        .filter(|port| *port > 0)
        .ok_or("NITLING_PORT must be a number from 1 to 65535.".to_string())
}

/// The folder where everything is stored.
fn data_dir() -> Result<PathBuf, String> {
    if let Some(folder) = std::env::var_os("NITLING_DATA_DIR") {
        return absolute(folder.as_ref());
    }
    platform::default_data_dir().ok_or(format!(
        "Set NITLING_DATA_DIR: {HOME_VARIABLE} is not set, so there is no default folder."
    ))
}

/// Makes the folder a full path, because the page can run from another folder.
fn absolute(data_dir: &Path) -> Result<PathBuf, String> {
    std::path::absolute(data_dir)
        .map_err(|error| format!("Can't use the data folder {}: {error}", data_dir.display()))
}
