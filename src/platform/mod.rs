//! Everything that differs between Windows and Unix (Linux and macOS).
//! Both files have the same functions, so the rest of the code doesn't need to know the system.

#[cfg(unix)]
mod unix;
#[cfg(windows)]
mod windows;

#[cfg(unix)]
pub use unix::*;
#[cfg(windows)]
pub use windows::*;
