//! The branches on the page: the list, the stacks they form, and what each one needs to show.

mod list;
mod on_page;
mod rewritten;
mod stacks;

pub use list::{Branch, add, get, get_unless_removed, list, remove};
pub use on_page::list_for_page;
pub use rewritten::find as find_rewritten;
pub use stacks::KnownAncestors;
