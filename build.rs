//! Runs before the build, and puts the finished page into the program.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// Writes a list of the page files. `src/server/page.rs` includes it.
fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=web/dist");

    let project = PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("set by cargo"));
    let files = built_files(&project.join("web/dist")).unwrap_or_else(|_| {
        println!(
            "cargo:warning=The page isn't built, so this Nitling has no page. Run `npm --prefix web ci` and \
             `npm --prefix web run build`, then build again."
        );
        Vec::new()
    });

    let entries: Vec<String> = files
        .iter()
        .map(|(address, file)| format!("({address:?}, include_bytes!({file:?})),\n"))
        .collect();
    let list = format!(
        "const BUILT_IN: &[(&str, &[u8])] = &[\n{}];\n",
        entries.concat()
    );
    let output = PathBuf::from(std::env::var_os("OUT_DIR").expect("set by cargo"));
    fs::write(output.join("built_in.rs"), list).expect("the build folder is writable");
}

/// The address and the place of every file that `npm run build` made.
fn built_files(folder: &Path) -> io::Result<Vec<(String, PathBuf)>> {
    let mut files = vec![(
        "/index.html".to_string(),
        fs::canonicalize(folder.join("index.html"))?,
    )];
    for entry in fs::read_dir(folder.join("assets"))? {
        let path = fs::canonicalize(entry?.path())?;
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        files.push((format!("/assets/{name}"), path));
    }
    Ok(files)
}
