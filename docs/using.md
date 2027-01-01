# Using Nitling

An agent wrote code for you. Here you read it, ask about it and send it back, without leaving the page. This guide follows
the order in which you do that. New here? Start with the [README](../README.md).

<img src="pictures/overview.png" alt="The whole page with seven numbers: the two creatures of the logo, the branches, the files, the buttons at the top, the timeline, a file with its changes, and a question with an answer.">

1. **The two creatures** and the words beside them say how this branch is doing. Click "2 answers for you" to go to the first one.
2. **The branches** that wait for you, in a box for each repo.
3. **The files** that changed in this branch.
4. **The buttons**: see the `Changes` or all the `Code`, say that it looks good, or send your comments.
5. **The timeline**: every commit of the branch. You choose which ones you see.
6. **The changes**, file by file.
7. **A comment**, with the answer of the agent under it.

**The guide**

- [The timeline](#the-timeline): [in Changes](#in-changes) and [in Code](#in-code)
- [Comments and questions](#comments-and-questions)
- [Reading the changes](#reading-the-changes)
- [The Code tab](#the-code-tab)
- [Markdown files](#markdown-files)
- [Branches and who is listening](#branches-and-who-is-listening)
- [Looks good](#looks-good)
- [The settings menu and more room](#the-settings-menu-and-more-room)

**To look things up**

- [Keys](#keys)
- [Commands](#commands)
- [Settings](#settings)
- [Your data](#your-data)
- [Limits and special files](#limits-and-special-files)

## The timeline

An agent made six commits, and you sent two comments. A bit later there are nine commits. You don't want to read everything
again: you want to see what the agent did with your comments. That is what the timeline is for.

### In Changes

This is the branch when you sent your comments:

<img src="pictures/timeline-parts.png" width="828" alt="The timeline above the diff: a line with six dots, of which the first and the last are larger, and a speech bubble after the last dot. Beside it: All 6 commits.">

1. **The two ends** are the larger dots, on the first and the last commit that you see. You see the changes of those two and of
   all commits between them.
2. **A dot is a commit**, the oldest on the left. Point at it for its name, its time and how many lines it changed.
3. **A mark is a review of yours.** A speech bubble means that you sent comments here, a check mark that you said it looks
   good. It stands after the last commit that was there then.

**See only what is new.** The agent answers and makes three more commits. The page says "New commits". Press `Refresh`, and it
starts with what changed since your last review:

<img src="pictures/timeline-since.png" width="828" alt="The timeline with nine dots. Only the last three are blue, right of the speech bubble. The words beside it have a ring: 3 of 9 commits, since your last review, 47 min ago. Below are the answer of the agent and the lines it changed for it.">

`Show everything` goes back to the whole branch, and `Since last review` returns here. The key `s` does both.

**See a few commits.** Drag an end to another dot. A small box names the commit it is on, and the page loads the changes when
you let go:

<img src="pictures/timeline-drag.png" width="828" alt="A moving picture: the mouse drags the right end of the timeline to the left, and then the left end to the right. The ends and the dots between them are blue, and the diff below changes to only those commits.">

You can also drag over some dots to choose those. When you see only a part, drag its blue line to move both ends. If you drag an
end past the other one, it goes on from there.

**See one commit.** Click its dot. Then `,` and `.` go to the earlier and the later one, so you can read the branch step by
step, in the order in which the agent wrote it:

<img src="pictures/timeline-one.png" width="828" alt="The eighth dot is large and blue, the others are hollow. A small box under it says: Add a button to use another address, 26 min ago, 6 lines added and 1 removed. The diff has only that commit.">

Both ends are on that dot now. Drag it to the left to add older commits, or to the right for newer ones. `Shift`+click on
another dot adds all commits up to that one.

**See what changed since an older review.** Click its mark.

Good to know:

- Send your comments while you see everything, or everything since your last review. If you only see a part, your comments
  arrive too, but there is no mark: you didn't look at the rest. `Looks good` is off then, for the same reason.
- A comment that you send by itself gives no mark either, and `Since last review` starts where it did before. Only `Send all`
  and `Looks good` count as a review.
- If the agent rebased the branch, your last review gets its own place at the start of the line. An end there is hollow, because
  that commit isn't on the branch any more. Changes that came from the base are left out.

### In Code

`Code` shows the whole repo, and it has the same line. But here you choose **one** commit, and you see every file as it was
then. Use it to find out how something worked before the agent changed it. This is the newest commit:

<img src="pictures/timeline-code-newest.png" width="828" alt="The Code tab at commit 9 of 9, the newest. The list of files says which are changed or new, and a green line marks two changed lines in Checkout.tsx.">

Click the second dot, and the same file is as it was seven commits ago:

<img src="pictures/timeline-code-older.png" width="828" alt="The same file at commit 2 of 9. The two lines are not there yet, the list of files has one file less, and nothing is marked as changed. On the right is the button Show newest.">

- **The file stays open.** If it didn't exist yet, the page says so.
- **The list of files and the search** are of that commit too. You only find what was there then.
- **The green marks are gone.** They, and the words "changed" and "new", belong to the commits that you chose in `Changes`. You
  only see them at the last one of those.
- **`,` and `.`** go to the earlier and the later commit. A click on a mark goes to the commit of that review.
- **`Show newest`** brings you back to the newest commit. `Changes` keeps its own choice: go there and back, and `Code` starts
  at the last commit that you see in `Changes`.

## Comments and questions

**Write one.** Click a line number or the `+` beside a line, or drag over a few numbers. Then choose what you want:

- `Change`: the agent changes the code, or says why not.
- `Question`: the agent only answers.

<img src="pictures/comment-writing.png" width="828" alt="A box under line 10 with the question: What happens when the stored address is from an older version and has no city? Question is chosen, and the box says that the agent answers and doesn't change code for it.">

`Comment on the whole branch` is for what isn't about a line.

**Send them together.** Your comments wait in your browser, also when you close the page. So read everything first, and change
your mind as often as you like. `Send all` sends the comments that you added on the branch you see. What you are still writing
stays, also a reply. An agent works best when it gets everything at once.

**Or send one right away**, for example a question that you need the answer to first. Click `Send` under a comment that waits, or
`Send now` in the box where you write. The others stay. An agent that listens starts on it at once, and gets the rest when it
waits again.

**Markdown works**, in your comments and in what the agent writes: lists, tables, bold, links and code between backticks. The
agent gets your text exactly as you typed it.

**Read the answer.** It comes under your comment:

<img src="pictures/comment-and-answer.png" width="828" alt="The question on line 10, and under it the answer of the agent: an address that misses a part isn't used any more, and the form starts empty.">

A reply goes out at once. `Close` folds a comment to one line, and `Reopen` undoes that. When the agent says that it is done,
the comment folds by itself, but not while you write in it or point at it. The answer to a question stays open until you fold or
close it.

**Close everything.** `Close all threads`, at the left above the changes, closes all comments and notes of the branch, also the
ones you don't see now. Its number says how many that are. Only a comment that you didn't send, and one where you are writing a
reply, stay as they are. If some still wait for an answer, it asks first: an agent that already works on one doesn't hear that you
closed it, and its answer comes in the closed comment. `Undo` puts everything back as it was.

**No answer?** Maybe the agent stopped after it got your comment. Click `Reply` and then `Send again`, and the next agent that
listens gets it. After 5 minutes without an answer, and with nobody listening, the comment shows that button itself.

**No agent connected?** `Copy as text`, beside `Send all`, copies the comments that no agent has received, sent or not. Paste them in
any chat. This sends nothing: they still wait for the next agent.

**The agent can start too.** It leaves a note where you should look well. All notes are also in a list at the top:

<img src="pictures/agent-note.png" width="828" alt="A note from the agent under line 5: older orders were rounded once, over the whole order. Their total can differ by a cent, so I left them as they are.">

When the code changes, a comment moves along to the nearest line that is still there, and it can show the old lines. If there
is no such line, it is at the top of the file or the page.

## Reading the changes

**Side by side.** Old code on the left, new code on the right, in all files. Good for lines that changed a little. Use the
switch, or press `v`. A comment sits on the side it is about. In a narrow window the changes stay inline.

<img src="pictures/side-by-side.png" width="828" alt="Three old lines in red on the left, and four new lines in green on the right. The switch Side by side has a ring around it.">

**Moved code is grey.** You don't have to read it again. Only what changed on the way is red and green, like the 100 that
became 80 here:

<img src="pictures/moved-code.png" width="828" alt="The new file discount.ts. The link at the top says: Moved from total.ts, 2 lines changed. Most lines are grey, and the two changed lines show their old text above them.">

Click the line above it to go to the other side. Small blocks, imports and copies don't count as moved.

**Hide whitespace changes.** Good after a reformat. Choose it in `Settings` at the bottom left. A line where only spaces, tabs or
the line end changed isn't marked any more, like with `git diff -w`, and you see the new version of it. Blank lines that were
added or removed stay. The page says in how many files something is hidden, with `Show them` beside it, and a file where nothing
else changed is folded. Look well when it matters: the indentation of Python and the spaces inside a string change what code does.
`Code` still marks every changed line.

**Not committed yet.** The page only shows commits. When the folder of the branch has other changes, or new files that git doesn't
ignore, a line above the changes says how many files. It goes away after the commit.

**Pictures.** A changed picture shows the old one next to the new one. In `Code`, an SVG has a switch, `Picture` or `Source`.

**Folded lines.** Click a bar like "13 unmodified lines" to see them, and `Fold again` to close them. Files that you rarely
read, like lock files, are last and start folded.

## The Code tab

A change is often only clear when you see the code around it. `Open in Code` on a file takes you to the whole file, and the
changes stay where they were. You can comment on any line here, and the `+` beside the name is for the whole file. A comment
on code that didn't change is at the top of `Changes`.

**Search** finds file names and text in the whole repo. Capital letters don't matter:

<img src="pictures/code-search.png" width="828" alt="The search box with lastAddress. Under it are 2 file names and 6 lines, with the found word in yellow.">

In `Changes`, select some text to get the button `Find in code`.

**Go to a definition.** Hold `Ctrl` (`Cmd` on a Mac) and click a name, to go to where it is made. Click it there, and you see
where it is used:

<img src="pictures/go-to-definition.png" width="828" alt="A list under the function lastAddress: Made here, 4 uses. Each has its file, its line number and its code.">

The Back button of your browser returns to where you were. If Nitling isn't sure, you get a list with the best guess first. It
understands Python, JavaScript, TypeScript and Rust. In other languages it searches for the word.

## Markdown files

Plans and documentation are easier to read as a page. In `Changes` you see the source first. Choose `Page` on a `.md` or
`.markdown` file. A green line marks what is new or changed. Point at a paragraph, a list item or a row of a table, and click
the `+` to comment on it:

<img src="pictures/markdown-page.png" width="828" alt="A Markdown file as a page, with headings and a table. Green lines mark the changed parts. Under a row of the table is a comment: Can we say why it is empty?">

The page shows the new version. What was only removed is in the source. In `Code`, a Markdown file starts as a page.

## Branches and who is listening

Every repo has its own box, with the newest branch first. "1 for you" counts the answers and notes that you haven't answered or
closed. Click the face in the corner of a box to see who is listening:

<img src="pictures/branches.png" width="612" alt="The box of the repo webshop with four branches, three of them connected by a line. A list beside it says: 2 sessions listening, VAT rounding and Address form, with their branches and since when.">

- **A face on a branch** means that an agent is waiting for your comments there. Each session has its own face.
- **A grey, sleeping face** means that nobody is listening. You can still send: your comments wait for the next agent.
- **A line between branches** means that they are built on top of each other, the lowest first. Read them in that order. "The
  branch below moved on" means that the lower branch has commits that this one doesn't have.

**Rewritten in.** Sometimes a higher branch changes or removes the same lines again. Those lines have a striped number, so you
don't comment on code that is already gone. Click the name to see the newer code:

<img src="pictures/rewritten.png" width="828" alt="Three lines of postcode.ts with striped line numbers. Above them: Rewritten in Say what is wrong.">

For one or two lines there are only the stripes. Point at the number to see which branch it is.

When an agent adds a branch, you get a small message: "Ready for review". The list, the answers and the faces update by
themselves. The changes don't, so nothing moves while you read: they wait until you press `Refresh`.

## Looks good

Nothing left to say? `Looks good` tells the agent that the code is fine. The timeline gets a green check mark:

<img src="pictures/looks-good.png" width="828" alt="The green creature looks happy. The words beside it: You said it looks good. This isn't approval to push. The timeline has a check mark after the last commit.">

It isn't approval to push. If the agent makes more commits, the page starts with what changed since then.

## The settings menu and more room

`Settings` is at the bottom left. Choose light or dark, inline or side by side, and if you want to
[hide whitespace changes](#reading-the-changes).

<img src="pictures/settings-menu.png" width="292" alt="The open settings menu above the button Settings, below the list of files. Theme has Light and Dark, and Light is chosen. Changes has Inline and Side by side, and Inline is chosen. Below is a box for Hide whitespace changes, without a check mark.">

Drag the right edge of the left pane, or the line above the files, to make a part bigger or smaller. In `Code` you can also
drag the edge of the list of files. A double click goes back to the automatic size. With the keyboard: go to the edge with
`Tab`, move it with the arrow keys, `Home` and `End`, and press `Enter` for the automatic size.

Your browser remembers your settings and the sizes.

## Keys

Press `?` on the page to see them there.

| Key | |
|---|---|
| `n` `p` | Next and previous change, past what only moved |
| `]` `[` | Next and previous file |
| `a` | Next thing that waits for you |
| `c` | Comment on this change |
| `t` | Changes or Code |
| `v` | Inline or side by side |
| `s` | Since your last review, or everything |
| `,` `.` | Earlier and later commit, when you see one commit |
| `d` `F12` | Go to where the selected name is made |
| `g` `Ctrl+K` | Go to a branch or file |
| `Ctrl+Enter` | Add the comment or send the reply |
| `Ctrl+Shift+Enter` | Send all your comments |
| `?` | Show the keys |

On the timeline, go to an end with `Tab`, or in `Code` to the chosen commit. The arrow keys move it, and `Home` and `End` go to
the limits.

## Commands

Your agent uses most of these. [Connect your agent](connect-an-agent.md#any-agent-with-a-command-line) explains them.

```text
nitling setup
nitling serve
nitling stop
nitling add <worktree> [--base <ref>] [--title <title>]
nitling wait [--json] [--as <name>] <id>...
nitling reply <comment-id> [--done]
nitling note <id> [--file <path> --line <n> or <n>-<m>]
nitling remove <id>
nitling mcp
nitling --version
nitling --help
```

You need three of them yourself. `setup` [installs or updates Nitling](../README.md#get-it). `serve` starts the page by hand;
normally the first branch does that. `stop` stops the page. Put `--data-dir <folder>` before the command to use another data
folder.

## Settings

These are environment variables. Set them for your agent too: it starts the page.

| Variable | |
|---|---|
| `NITLING_PORT` | The port of the page. Otherwise 26400. |
| `NITLING_DATA_DIR` | The data folder, see below. |
| `NITLING_NO_BROWSER` | Set it to `1` and the page doesn't open by itself. |

`NITLING_PROGRAM` is for the [Claude Code plugin](connect-an-agent.md#claude-code). `NITLING_WEB_DIR` is for
[working on Nitling](https://github.com/rafaliazz/nitling/blob/main/CONTRIBUTING.md).

## Your data

Your comments and the answers are files on your disk, as plain text:

| System | Folder |
|---|---|
| Windows | `%LOCALAPPDATA%\nitling` |
| Linux | `$XDG_DATA_HOME/nitling`, or `~/.local/share/nitling` when that isn't set |
| macOS | `~/Library/Application Support/nitling` |

- `branches` has the branches on the page, `removed` the ones you took off.
- `sent` has comments that no agent has received, `delivered` the ones that an agent did.
- `events` has the answers and notes, and what you closed.
- `locks` shows which branches have an agent waiting, and who that is.

Nitling never deletes a conversation. Add a removed branch again and it is back. To delete everything, stop Nitling and
remove the folder. Comments you haven't sent, your settings, and the sizes of the panes are in your browser and not here.

If one file is damaged, the rest keeps working and the page names the file.

## Limits and special files

**Markdown in messages.** A single line end stays, and HTML is shown as text. No pictures are loaded, only their description and
address are shown. A link to a file is shown as it was written. A message over 512 KB, or with very many or deeply nested parts,
is plain text.

**The timeline** has the newest 200 commits. A merge is one commit.

**Folded files.** Lock files, snapshots, generated and minified files, and `openspec/` start folded. So does a file with more
than 10,000 changed lines, for example because all its line endings changed. `Show` can take some seconds then.

**Files with a note** instead of lines, or above them:

- **Too large to show**: a file over 5 MB. All changed files together stay under 32 MB, old and new text counted together, and
  what doesn't fit is left out. The note says how large the file is.
- **A link, or another git repo** (a submodule): where it goes, or its old and new commit.
- **Can be run as a program now**: the file mode changed, also when no line did.
- **Hidden characters**: characters that you can't see, or that change the order of the text. The note writes them out, like
  `\u{202e}`. Look well at such a line. Emoji and normal text in other languages almost never get this note.
- **This file can't be shown**: something went wrong with this one file. The others still work, and your comments are kept.

**No colours.** Ada, AutoHotkey 2, DAX, Dream Maker, GLSL, Gnuplot, Nginx (and other `.conf` files), Org, Racket, Tcl and V
have none, because the license of their colour rules doesn't fit Nitling's, or there are no such rules.

**Markdown pages.**

- Pictures of the repo are shown, also from `<img>` and `<picture>`. Nothing is loaded from outside: such a picture is its
  description and its address. Other HTML is shown as text.
- A link to a file of the repo opens it in `Code`. Point at any other link to see where it really goes.
- A jump to a line opens the source. Nitling remembers `Page` or `Source` for each file until you reload.
- A file over 512 KB, or with very many or deeply nested parts, only has the source.

**Not committed yet.** Nitling doesn't run the filter programs of a repo. So a file of Git LFS can count as not committed when it
was only written again. Changes inside a submodule don't count.

**Definitions.** Nitling only reads the files, nothing from the repo runs. Files over 512 KB are left out, and so are uses
under another name (`import a as b`). When a name comes from a package outside the repo, the page says so.