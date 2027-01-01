<p align="center">
  <img src="docs/logo/mascot.svg" alt="The logo: two round creatures, a red one behind a green one" height="96">
</p>

<h1 align="center">Nitling</h1>

<p align="center"><strong>Leave a nit. A nitling fixes it.</strong></p>

<p align="center">Review the branches of your coding agents on a page on your own computer, before anything is pushed.</p>

<p align="center"><sub>A nit is a small remark about code. The nitling is your agent.</sub></p>

![The page: branches of three repos on the left, the diff of one branch on the right, with a question and the answer of the agent under a line.](docs/pictures/page-light.png)

- **All branches that wait for you are on one page**, from all your repos and agents.
- **Comment on lines, like in a pull request.** The comment goes straight to the agent that made the branch. It changes the
  code or answers under your comment.
- **After new commits you only see what is new** since your last review.

![A question on a changed line, and the answer of the agent under it.](docs/pictures/comment-and-answer.png)

The **Code** tab has all other files too. Search in them, comment on any line, or `Ctrl`+click a name to see where it is made.

![The Code tab: the files of the branch, and one open file with the changed lines marked.](docs/pictures/code-tab.png)

## Get it

You need [Git](https://git-scm.com) 2.45 or newer and a coding agent, like Claude Code. With [Node](https://nodejs.org), run:

```bash
npx nitling setup
```

This puts Nitling in a folder of your own user, and connects the agents that it finds: Claude Code, Codex, Cursor (now called
Grok Build), Copilot CLI, Antigravity CLI and Gemini CLI. It needs no administrator. To update, run `npx nitling@latest setup`.

<details>
<summary>Without Node</summary>

1. Download the file for your system from the [releases page](https://github.com/rafaliazz/nitling/releases):
   `windows-x64.zip`, `linux-x64.tar.gz`, `macos-arm64.tar.gz` (Apple chip) or `macos-x64.tar.gz` (Intel).
2. Unpack it, open a terminal in the folder that comes out, and run `./nitling setup`. After that you can delete the download.

To update, do the same with the new file. The programs aren't signed, so your system can warn you:

- **Windows**: run `Unblock-File <the zip>` in PowerShell before you unpack it. If you see "Windows protected your PC", choose
  "More info" and then "Run anyway".
- **macOS**: the first `./nitling setup` is blocked. Open System Settings, "Privacy & Security", choose "Open Anyway" within an
  hour, and run it again. [Apple explains it here](https://support.apple.com/guide/mac-help/open-an-app-by-overriding-security-settings-mh40617/mac).

</details>

<details>
<summary>Or build it yourself</summary>

You need [Rust](https://rustup.rs) 1.101 or newer with a C linker (rustup says what is missing), and [Node](https://nodejs.org)
24. On Ubuntu, `sudo apt install build-essential` gives the linker.

```bash
git clone https://github.com/rafaliazz/nitling
cd nitling
npm --prefix web ci
npm --prefix web run build
cargo build --release --locked
```

Then run `target/release/nitling setup`.

</details>

## Your first review

This is for the agents that setup connects. **We only did whole reviews with Claude Code.** Nobody has done one with the others
yet, and they don't wake up when you send a comment: if yours stopped waiting, say "check my review". What is different for each
agent, and how to connect VS Code and others, is in [Connect your agent](docs/connect-an-agent.md).

1. Start a new session in your project. Let it make something on a branch, and say: "I want to review this."
2. The page opens in your browser. Drag over line numbers, write a comment, and press `Send all`.
3. The agent answers under your comment. Press `Looks good` when you are happy.

Page not there? Open <http://127.0.0.1:26400/>, or look at
[When something goes wrong](docs/connect-an-agent.md#when-something-goes-wrong).

## Good to know

- **Only for a computer that you use alone.** Anyone who is logged in on the same computer can open the page and read your code
  and comments. Other computers can't.
- **Nitling sends nothing to the internet.** Your agent does: it sends your code and comments to its own AI service, like
  always.
- **"Looks good" isn't approval to push.** Nitling never pushes or merges, and tells the agent not to. It can't stop an agent
  that has the right to push.
- **Only commits are shown**, not changes that aren't committed yet.
- **On macOS only the automatic tests have run.** Nobody has used it there yet. Tell us how it goes.
- **Your comments are files on your disk**: in `%LOCALAPPDATA%\nitling` on Windows, `~/.local/share/nitling` on Linux and
  `~/Library/Application Support/nitling` on macOS.

## More

- [Using Nitling](docs/using.md): everything the page can do, keys, settings and files
- [Connect your agent](docs/connect-an-agent.md): other agents, all tools, and what to do when it doesn't work
- [Contributing](https://github.com/rafaliazz/nitling/blob/main/CONTRIBUTING.md) and
  [security](https://github.com/rafaliazz/nitling/blob/main/SECURITY.md)
- [MIT license](LICENSE)
