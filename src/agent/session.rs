//! The Claude Code session that started this command.
//! When it is killed, its `wait` would still take the next comment, and nobody would read that.

use crate::platform;

/// The process of that session. It is empty for other agents.
#[derive(Default)]
pub struct Session {
    process: Option<u32>,
}

impl Session {
    /// Claude Code gives its own process id to every command, in `CLAUDE_PID`.
    pub fn that_started_this() -> Self {
        let id = std::env::var("CLAUDE_PID").ok();
        let process = id.and_then(|id| id.parse().ok());
        Self {
            process: process.filter(|id| platform::is_running(*id) == Some(true)),
        }
    }

    /// Only true when the process has really stopped. When the system can't tell, it isn't gone.
    pub fn is_gone(&self) -> bool {
        self.process
            .is_some_and(|id| platform::is_running(id) == Some(false))
    }
}
