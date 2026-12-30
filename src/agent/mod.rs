//! What a coding agent uses: put a branch on the page, wait for comments, and answer them.
//! The commands in `main.rs` and the MCP tools both use this.

mod answer;
pub mod mcp;
mod propose;
mod session;
mod wait;

pub use answer::{note, read_text, reply};
pub use propose::{Proposal, put_on_page};
pub use session::Session;
pub use wait::{Waiter, as_text};

#[cfg(test)]
pub use wait::tests;
