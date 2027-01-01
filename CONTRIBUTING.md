# Contributing

Questions, ideas and bugs go to [Issues](https://github.com/rafaliazz/nitling/issues). For a security problem, see
[SECURITY.md](SECURITY.md). For anything bigger than a small fix, open an issue before you build it.

## Build and run

You need [Rust](https://rustup.rs) 1.101 or newer with a C linker, [Node](https://nodejs.org) 24, and Git 2.45 or newer. The
browser tests use Edge on Windows, and Chrome, Edge or Chromium on Linux and macOS.

```bash
npm --prefix web ci
npm --prefix web run build
cargo build --locked
```

The page is built into the program, so build the page first. Use another port and data folder than your own Nitling. In Bash:

```bash
export NITLING_PORT=26500 NITLING_DATA_DIR="$PWD/target/data" NITLING_NO_BROWSER=1
target/debug/nitling add <folder of a repo with a branch>
```

In PowerShell:

```powershell
$env:NITLING_PORT = "26500"; $env:NITLING_DATA_DIR = "$PWD/target/data"; $env:NITLING_NO_BROWSER = "1"
target/debug/nitling add <folder of a repo with a branch>
```

Open <http://127.0.0.1:26500/>. Run `target/debug/nitling stop` before you build again: Windows locks a program that runs.

When you only change the page, set `NITLING_WEB_DIR` to `web/dist`. After `npm --prefix web run build`, start the page again and
it has your change, without `cargo build`.

## Checks

GitHub runs these for every pull request, on Windows, Linux and macOS. The browser tests run on Windows and Linux. Use Bash for
this list, on Windows that is Git Bash.

```bash
npm --prefix web ci
npm --prefix web run check
npm --prefix web test
npm --prefix web run build
node scripts/licenses.mjs > /dev/null
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo build --locked
npm --prefix web run e2e
```

## Where things are

`src` is the program, in Rust:

- `main.rs`: the commands
- `agent`: what agents use, like MCP, `wait`, `reply` and `note`
- `review`: comments, conversations and who listens
- `branches`: the list on the page, and branches on top of each other
- `git`: every call to git
- `setup.rs`: `nitling setup`
- `server`: the page and the addresses it asks
- `storage`: files on disk
- `platform`: what differs between Windows, Linux and macOS

`web/src` is the page, in TypeScript and React. Each folder has its own styles and tests:

- `app`: puts the page together
- `branches`, `diff`, `conversation`, `code`, `timeline`, `mascot`: one part of the page each
- `markdown`: shows a Markdown file as a page, and the Markdown in messages
- `pictures`: gets pictures of the repo, and checks them before they are shown
- `definitions`: finds where a name is made, with a folder for each language. Start in `find.ts`
- `navigation`: keys, jumps and addresses
- `shared`: talks to the server, and small things that are used everywhere

`web/e2e` has the browser tests, `integrations/claude-code` the plugin, `integrations/agents` the skill for other agents, `npm`
what the npm packages have, and `docs` the documentation.

`scripts/pictures.mjs` makes every picture in `docs/pictures`, from the made-up projects in `scripts/made-up-shop.mjs`. After a
change that you can see on the page, build the page and the program, run this, and look at the pictures:

```bash
node scripts/pictures.mjs
```

## How we write code

- A clear, simple name comes first. Then one short comment on top of each file and each function says what it is for.
- The smallest thing that works. No option or layer for later.
- A test for what can really break. Take your change out once, to see that the test fails without it.
- Text that people read is short and plain English.
- Small pull requests, with one reason each.
- No Docker and no new dependency without an issue first.

Two things are never up for discussion: a comment must not get lost, and the page must not send anything outside the computer.

## Make a release

For maintainers.

1. Change the version in `Cargo.toml` and `integrations/claude-code/nitling/.claude-plugin/plugin.json`. Run `cargo build` to
   change it in `Cargo.lock`. Put a part `## 0.2.0` at the top of `CHANGELOG.md`: it becomes the text of the release.
   Keep each paragraph there on one line, because GitHub shows every line break in that text. Merge this.
2. Put a tag on that commit of `main`, with the same version, and push it:

   ```bash
   git tag v0.2.0
   git push origin v0.2.0
   ```

3. The Release workflow builds the programs, makes npm packages of the same programs, installs those on every system, and makes a
   draft on the releases page. It stops if the tag and the version in
   `Cargo.toml` differ, or if `CHANGELOG.md` has no part for this version.
4. Download one file and try it. Read the text of the draft. Then publish it.
5. The job "Publish on npm" waits for a yes. Give it, and try `npx nitling@latest setup`. The first version goes
   [by hand](#npm-the-first-time).

To rehearse, start the Release workflow by hand on a branch. It builds and tries the same files, and publishes nothing.

### npm, the first time

npm only trusts a workflow for packages that exist already. So a maintainer publishes the first version by hand, from an npm
account with two-factor authentication. Do this before the repo is public and before you publish the draft: the README says
`npx nitling setup`, and until then anybody can take the name `nitling`.

1. Download `npm` from the page of the workflow run of the tag, within 30 days, and unpack it. It has five packages.
2. Run this there, with the npm account `rafaliazz`, because the programs are in its scope, like
   `@rafaliazz/nitling-win32-x64`. `nitling` comes last, because it needs the others:

   ```bash
   npm login
   for name in rafaliazz-nitling-win32-x64 rafaliazz-nitling-linux-x64 rafaliazz-nitling-darwin-arm64 rafaliazz-nitling-darwin-x64 nitling; do
     npm publish "./$name-0.1.0.tgz" || break
   done
   ```

3. Try `npx nitling setup`. Then make the repo public and publish the draft.

Do the rest right before the second release, because npm forgets a trusted workflow that publishes nothing within 2 days:

1. On GitHub, make the environment `npm` with yourself as required reviewer. This needs a public repo or GitHub Enterprise.
2. Let npm trust the workflow. This needs npm 11.15 or newer:

   ```bash
   for name in @rafaliazz/nitling-win32-x64 @rafaliazz/nitling-linux-x64 @rafaliazz/nitling-darwin-arm64 @rafaliazz/nitling-darwin-x64 nitling; do
     npm trust github "$name" --repo rafaliazz/nitling --file release.yml --env npm --allow-publish --yes
   done
   ```

3. Last, give the repo on GitHub an Actions variable `PUBLISH_TO_NPM` with the value `yes`. Without it, the job never runs.

No token is stored anywhere. More: [trusted publishing](https://docs.npmjs.com/trusted-publishers) and
[`npm trust`](https://docs.npmjs.com/cli/v11/commands/npm-trust).
