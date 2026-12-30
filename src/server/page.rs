//! The files of the page itself. They are built into the program.

use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

include!(concat!(env!("OUT_DIR"), "/built_in.rs"));

const SECRET_PLACEHOLDER: &str = "__NITLING_SECRET__";

/// One file, ready to be sent to the browser.
pub struct PageFile {
    pub content_type: &'static str,
    pub body: Vec<u8>,
}

/// The files by address, with the secret in the HTML.
/// `NITLING_WEB_DIR` reads them from a folder, to try a change without building the program again.
pub fn load(secret: &str) -> Result<HashMap<String, PageFile>, String> {
    let files = match std::env::var_os("NITLING_WEB_DIR") {
        Some(folder) => read_folder(Path::new(&folder)).map_err(|error| {
            let folder = PathBuf::from(folder);
            format!("Can't read the page in {}: {error}", folder.display())
        })?,
        None => BUILT_IN
            .iter()
            .map(|(address, body)| (address.to_string(), body.to_vec()))
            .collect(),
    };

    let mut page = HashMap::new();
    for (address, body) in files {
        if address == "/index.html" {
            let index = String::from_utf8_lossy(&body).replace(SECRET_PLACEHOLDER, secret);
            let file = PageFile {
                content_type: "text/html; charset=utf-8",
                body: index.into_bytes(),
            };
            page.insert("/".to_string(), file);
        } else {
            let content_type = content_type(&address);
            page.insert(address, PageFile { content_type, body });
        }
    }
    if page.is_empty() {
        return Err(
            "This Nitling was built without the page. Run `npm --prefix web ci` and \
             `npm --prefix web run build`, then `cargo build` again."
                .to_string(),
        );
    }
    Ok(page)
}

/// Reads a page that was built in a folder.
fn read_folder(folder: &Path) -> io::Result<Vec<(String, Vec<u8>)>> {
    let index = fs::read(folder.join("index.html"))?;
    let mut files = vec![("/index.html".to_string(), index)];
    for entry in fs::read_dir(folder.join("assets"))? {
        let path = entry?.path();
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        files.push((format!("/assets/{name}"), fs::read(&path)?));
    }
    Ok(files)
}

/// What kind of file it is, for the browser.
fn content_type(address: &str) -> &'static str {
    match address.rsplit('.').next() {
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("wasm") => "application/wasm",
        _ => "application/octet-stream",
    }
}
