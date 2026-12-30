import assert from "node:assert/strict";
import { test } from "node:test";
import { goFrom } from "../fakeRepo.ts";

const go = goFrom({
  "Cargo.toml": `[package]\nname = "shop"\n[dependencies]\nserde = "1"\n`,
  "src/main.rs": `mod store;
use store::{Store, git};

fn main() {
    let store = Store::new();
    let git = git::open(&store);
    let git = git.unwrap();
    println!("{}", store.rows.len() + git.size);
    if let Some(row) = store.first() {
        row.show();
    }
    let known: serde::Value = todo();
}

mod tests {
    use super::*;
    fn check() { main(); }
}
`,
  "src/store/mod.rs": `pub mod git;
#[derive(Clone)]
pub struct Store { pub rows: Vec<Row> }
pub struct Row;
impl Row {
    pub fn show(&self) {}
}
impl Store {
    pub fn new() -> Self { Self { rows: vec![] } }
    pub fn first(&self) -> Option<&Row> { self.rows.first() }
}
`,
  "src/store/git.rs": `use super::Store;
pub struct Repo { pub size: usize }
pub fn open(_: &Store) -> Option<Repo> { None }
`,
});

test("a module and a variable with the same name stay apart", async () => {
  assert.equal(await go("src/main.rs", "let git = "), "src/store/git.rs:1");
  assert.equal(await go("src/main.rs", "let git = git::open(&store);\n    let git = "), "src/main.rs:6");
});

test("modules, use and stars lead to the item", async () => {
  assert.equal(await go("src/main.rs", "git = git::"), "src/store/git.rs:3");
  assert.equal(await go("src/main.rs", "fn check() { "), "src/main.rs:4");
  assert.equal(await go("src/store/git.rs", "use super::"), "src/store/mod.rs:3");
});

test("fields and methods are found through types, also in a macro", async () => {
  assert.equal(await go("src/main.rs", "row."), "src/store/mod.rs:6");
  assert.equal(await go("src/main.rs", `"{}", store.`), "src/store/mod.rs:3");
  assert.equal(await go("src/main.rs", "len() + git."), "src/store/git.rs:2");
});

test("other crates are outside", async () => {
  assert.equal(await go("src/main.rs", "store.rows."), "outside std");
  assert.equal(await go("src/main.rs", "serde::"), "outside serde");
});
