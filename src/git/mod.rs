//! Everything that asks git something. Git only reads here: a reviewed repo is never changed.

pub mod code;
mod command;
pub mod commits;
mod diff;
mod gone;
mod picture;
mod repo;
pub mod since;
mod uncommitted;

pub use command::{
    ExtraObjects, command_without_attributes, git, git_line, git_with, git_without_attributes,
};
pub use diff::{
    ChangedFile, Content, LINK_MODE, NOT_TEXT, SUBMODULE_MODE, read_blobs, read_branch_diff,
    read_changed_files, read_content, read_file, too_large,
};
pub use gone::{Place, find_gone_lines};
pub use repo::{
    CheckedOut, closest_base, has_commit, last_subject, latest_commit, latest_commits,
    read_checked_out, resolve_commit,
};
pub use uncommitted::count_uncommitted;
