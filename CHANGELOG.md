# Changelog

The part of a version is also the text of its release.

## 0.2.0

- `nitling setup` connects more agents: Codex, Cursor (called Grok Build now), Copilot CLI, Antigravity CLI and Gemini CLI. It looks for their commands, adds only `nitling` to their own settings, and puts one skill for all of them in `~/.agents/skills/nitling-review`. VS Code reads the same file as Copilot CLI.
- Nobody has done a whole review with these agents yet. They don't wake up when you send a comment: if yours stopped waiting, say "check my review". Most of them ask you before they use a tool of Nitling. [The guide](https://github.com/rafaliazz/nitling/blob/main/docs/connect-an-agent.md) says what is different for each one.
- The page shows agents with a plain name, like "Gemini CLI".
- When setup can't connect one agent, it still connects the others.
- A comment isn't lost anymore when the agent gives up on `wait_for_comments` right when you send it.
- Agents other than Claude Code have to say which folder they want to review. Before, Nitling could take the wrong one.
- Codex doesn't ask you before every wait, because the tools now say that they change nothing outside Nitling.

## 0.1.0

Nitling is a page on your own computer where you review the branches of your coding agents, before anything is pushed. You comment on lines, the comments go straight to the agent, and its answers come under them.

**What it can do**

- All branches that wait for you on one page, from all your repos and agents.
- Comments and questions on lines, with the answers of the agent under them. Both can have Markdown.
- After new commits, only what is new since your last review.
- The diff inline, or the old and new code side by side.
- A settings menu, where you can also hide changes in whitespace.
- A line that says when the branch has work that isn't committed yet.
- Your comments as text to paste in any chat, for when no agent is connected.
- Code that only moved is grey, and branches on top of each other are connected.
- All files of the branch in the Code tab, with search, and `Ctrl`+click to go to where a name is made in Python, JavaScript, TypeScript and Rust.
- Markdown files as a formatted page, where you can comment too.
- Pictures of the repo on a Markdown page and in Code, and the old and new one next to each other in the diff.
- A plugin for Claude Code, an MCP server for other agents, and commands for the rest.

**How to get it**

With Node: `npx nitling setup`. Without Node, download the file for your system, unpack it, and run `nitling setup` in that folder:

| System | File |
|---|---|
| Windows | `windows-x64.zip` |
| Linux | `linux-x64.tar.gz` |
| macOS with an Apple chip | `macos-arm64.tar.gz` |
| macOS with an Intel chip | `macos-x64.tar.gz` |

More is in the [README](https://github.com/rafaliazz/nitling#get-it).

**What to know**

- The programs aren't signed, so Windows and macOS can warn you about a download. The README says what to do.
- We did whole reviews with Claude Code on Windows. Codex, Cursor and other agents should work through MCP, but nobody has tried them yet.
- On macOS only the automatic tests have run. Nobody has used it there yet.
- Use it only on a computer that you use alone. Anyone who is logged in on the same computer can open the page.
- "Looks good" isn't approval to push. Nitling tells your agent that, but it can't stop an agent that has the right to push.
