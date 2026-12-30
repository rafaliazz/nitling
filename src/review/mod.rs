//! Comments, the conversations they start, and who waits for them.

mod comment;
pub mod conversation;
pub mod hidden;
pub mod inbox;
pub mod listener;
pub mod reviewer;

pub use comment::{Comment, Kind, Place, QuotedLine, Review, View, printable, printable_lines};
