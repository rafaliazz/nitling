//! The web server behind the page. It only listens on this computer.

mod cache;
mod page;
mod routes;
pub mod start;

pub use routes::run;
use routes::{SECRET_HEADER, address};
