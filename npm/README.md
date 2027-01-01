# Nitling

Review the branches of your coding agents on a page on your own computer, before anything is pushed. Comment on lines, like in a
pull request, and the comment goes straight to the agent that made the branch.

```bash
npx nitling setup
```

This puts Nitling in a folder of your own user and connects the agents that it finds: Claude Code, Codex, Cursor (now called Grok
Build), Copilot CLI, Antigravity CLI and Gemini CLI. Then start a new session, let it make something on a branch, and say: "I want
to review this."

We only did whole reviews with Claude Code. Nobody has done one with the others yet, and they don't wake up when you send a comment:
if yours stopped waiting, say "check my review". For any other agent, setup prints the command to add as MCP server.

You need Git 2.45 or newer. There are programs for Windows (x64), Linux (x64) and macOS.

[How it works, with pictures](https://github.com/rafaliazz/nitling#readme) ·
[Connect your agent](https://github.com/rafaliazz/nitling/blob/main/docs/connect-an-agent.md) ·
[What's new](https://github.com/rafaliazz/nitling/blob/main/CHANGELOG.md)
