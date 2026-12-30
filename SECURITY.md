# Security

Found a problem? Don't open an issue. Use
[Report a vulnerability](https://github.com/rafaliazz/nitling/security/advisories/new), which only the maintainers can read. Say
what happens, and how to repeat it. Only the newest release gets fixes.

## What Nitling protects against

- **Other web pages in your browser.** They can't read your reviews or send comments. The page only answers to its own address
  and needs a secret that is new at every start.
- **Other computers.** The page listens on `127.0.0.1` only.
- **The code you review.** Code, file names and comments are shown as text and never run. Pictures are shown, but a script in
  an SVG doesn't run, and a picture from the internet is never loaded. Changing files or settings in a repo must not make
  Nitling run something.
- **Code that hides something from you.** In Changes, new and changed lines with hidden characters, or with characters that
  change the order of the text, get a warning. The Code tab has no warning. The agent gets these characters written out. A
  branch can't keep its files out of the search or the diff with `.gitattributes`.

## What it doesn't protect against

- **Other people on the same computer.** Anyone who is logged in can open the page, read your code and comments, and send
  comments to your agent. Don't use Nitling on a computer that you share.
- **Programs that run as you.** They can read the data folder, like all your files.
- **Text that talks to your agent.** Code or a file name can say "push this now". Nitling marks for the agent what is a message
  from you and what is code, but it can't promise what the agent does with it.
- **Your agent.** Nitling tells it that comments are never approval to push, merge or delete. It can't stop an agent that has
  the right to do that.
