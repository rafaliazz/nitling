//! Starts, checks and stops the page from the command line.
//! These functions talk to the page over HTTP, like the browser does.

use std::io::{self, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use crate::platform;
use crate::server::{self, SECRET_HEADER};

const LARGEST_ANSWER: u64 = 1024 * 1024;

/// Finds out if the port can be used, before something is stored.
/// A page that already runs must use the same data folder.
pub fn check(port: u16, data_dir: &Path) -> Result<(), String> {
    match find_secret(port)? {
        Some(secret) => check_data_dir(port, &secret, data_dir),
        None => Ok(()),
    }
}

/// Says if Nitling's page runs on this port.
pub fn is_running(port: u16) -> bool {
    find_secret(port).is_ok_and(|secret| secret.is_some())
}

/// Makes sure the page runs. It starts one in the background when there is none.
pub fn page(port: u16, data_dir: &Path, id: &str) -> Result<(), String> {
    if find_secret(port)?.is_none() {
        start_server(port, data_dir, id)
            .map_err(|error| format!("Can't start the page: {error}"))?;
    }
    match wait_until(port, |secret| secret.is_some()) {
        Some(Some(secret)) => check_data_dir(port, &secret, data_dir),
        _ => Err("The page didn't start. Run `nitling serve` to see why.".to_string()),
    }
}

/// Asks the page to stop, and waits until it has.
pub fn stop(port: u16) -> Result<(), String> {
    let Some(secret) = find_secret(port)? else {
        return Err(format!("Nitling isn't running on port {port}."));
    };
    match ask(port, "POST", "/api/stop", &secret) {
        Ok((200, _)) => {}
        Ok(_) => return Err("This Nitling is too old to be stopped this way.".to_string()),
        Err(error) => return Err(format!("Can't reach Nitling: {error}")),
    }
    wait_until(port, |secret| secret.is_none())
        .map(drop)
        .ok_or("Nitling is still busy. Try again in a moment.".to_string())
}

/// Looks again and again until the page is there or gone, for at most 10 seconds.
fn wait_until(port: u16, is_ready: impl Fn(&Option<String>) -> bool) -> Option<Option<String>> {
    let give_up_at = Instant::now() + Duration::from_secs(10);
    while Instant::now() < give_up_at {
        if let Ok(secret) = find_secret(port)
            && is_ready(&secret)
        {
            return Some(secret);
        }
        thread::sleep(Duration::from_millis(50));
    }
    None
}

/// Starts this same program as the page, without a window and without output.
fn start_server(port: u16, data_dir: &Path, id: &str) -> io::Result<()> {
    let mut command = Command::new(platform::own_program()?);
    command
        .args(["serve", "--by-itself", id])
        .env("NITLING_PORT", port.to_string())
        .env("NITLING_DATA_DIR", data_dir)
        .current_dir(data_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    platform::start_in_background(&mut command)
}

/// The secret of the page that runs, or nothing when the port is free.
/// It is an error when another program answers there.
fn find_secret(port: u16) -> Result<Option<String>, String> {
    let something_else = || {
        format!("Another program answers on port {port}. Set NITLING_PORT to use a different one.")
    };
    match ask(port, "GET", "/", "") {
        Ok((_, body)) => secret_in(&body).map(Some).ok_or_else(something_else),
        Err(error) if error.kind() == io::ErrorKind::NotConnected => Ok(None),
        Err(_) => Err(something_else()),
    }
}

/// Reads the secret from the HTML. This is also how we know that it is Nitling.
fn secret_in(page: &str) -> Option<String> {
    let (_, after) = page.split_once("name=\"nitling-secret\" content=\"")?;
    let (secret, _) = after.split_once('"')?;
    let is_secret = secret.len() == 64 && secret.bytes().all(|digit| digit.is_ascii_hexdigit());
    is_secret.then(|| secret.to_string())
}

/// Refuses a page that shows another data folder, because the branch wouldn't be on it.
fn check_data_dir(port: u16, secret: &str, data_dir: &Path) -> Result<(), String> {
    let folder = match ask(port, "GET", "/api/data-dir", secret) {
        Ok((200, body)) => serde_json::from_str::<PathBuf>(&body).ok(),
        _ => None,
    };
    match folder {
        Some(folder) if folder.canonicalize().ok() == data_dir.canonicalize().ok() => Ok(()),
        Some(folder) => Err(format!(
            "The page on port {port} shows the branches in {}, not the ones in {}.",
            folder.display(),
            data_dir.display()
        )),
        None => Err(format!(
            "An older Nitling runs on port {port}. Stop it, then try again."
        )),
    }
}

/// Sends one small HTTP request and gives the status and the text.
fn ask(port: u16, method: &str, path: &str, secret: &str) -> io::Result<(u16, String)> {
    let address = server::address(port);
    let mut connection = TcpStream::connect_timeout(
        &SocketAddr::from(([127, 0, 0, 1], port)),
        Duration::from_millis(300),
    )
    .map_err(|_| io::Error::from(io::ErrorKind::NotConnected))?;
    connection.set_read_timeout(Some(Duration::from_secs(5)))?;
    write!(
        connection,
        "{method} {path} HTTP/1.0\r\nHost: {address}\r\nOrigin: http://{address}\r\n\
         {SECRET_HEADER}: {secret}\r\nContent-Length: 0\r\n\r\n"
    )?;

    let mut answer = Vec::new();
    connection.take(LARGEST_ANSWER).read_to_end(&mut answer)?;
    let answer = String::from_utf8_lossy(&answer);
    let status = answer
        .split(' ')
        .nth(1)
        .and_then(|status| status.parse().ok());
    match (status, answer.split_once("\r\n\r\n")) {
        (Some(status), Some((_, body))) => Ok((status, body.to_string())),
        _ => Err(io::Error::other("this isn't a web server")),
    }
}
