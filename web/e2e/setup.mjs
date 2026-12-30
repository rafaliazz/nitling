import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";

const folder = mkdtempSync(join(tmpdir(), "nitling-e2e-"));
const isWindows = process.platform === "win32";
const name = isWindows ? "nitling.exe" : "nitling";
const browsers = isWindows ? ["msedge"] : ["chrome", "msedge", "chromium"];
const program = join(folder, name);
const port = await freePort();
const { CLAUDE_CODE_SESSION_ID, CLAUDECODE, CLAUDE_PROJECT_DIR, AI_AGENT, ...ownEnv } = process.env;
const env = {
  ...ownEnv,
  NITLING_PORT: String(port),
  NITLING_DATA_DIR: join(folder, "data"),
  NITLING_NO_BROWSER: "1",
};
const waits = [];
let server;

export const address = `http://127.0.0.1:${port}/`;

export async function startServer() {
  copyFileSync(join(import.meta.dirname, "../../target/debug", name), program);
  server = spawn(program, ["serve"], { env, stdio: "ignore", windowsHide: true });
  for (let tries = 0; tries < 50 && !(await isUp()); tries += 1) await sleep(200);
}

process.on("exit", () => [server, ...waits].forEach((started) => started?.kill()));

export async function openPage() {
  const browser = await startBrowser();
  return browser.newPage();
}

async function startBrowser() {
  const problems = [];
  for (const channel of browsers) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch (problem) {
      problems.push(problem.message);
    }
  }
  throw new Error(`No browser starts:\n${problems.join("\n")}`);
}

export function makeRepo(name, files) {
  const repo = join(folder, name);
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  commit(repo, files, "Base");
  git(repo, "switch", "-q", "-c", "feat");
  return repo;
}

export function commit(repo, files, message) {
  for (const [name, contents] of Object.entries(files)) {
    if (contents === null) {
      git(repo, "rm", "-q", name);
      continue;
    }
    mkdirSync(dirname(join(repo, name)), { recursive: true });
    writeFileSync(join(repo, name), contents);
  }
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", message);
}

export function git(repo, ...options) {
  const settings = ["user.name=Test", "user.email=test@localhost", "core.autocrlf=false", "commit.gpgsign=false"];
  const all = [...settings.flatMap((setting) => ["-c", setting]), ...options];
  return execFileSync("git", all, { cwd: repo, encoding: "utf8", windowsHide: true }).trim();
}

export function nitling(...options) {
  return execFileSync(program, options, { env, encoding: "utf8", windowsHide: true });
}

export function reply(id, input, ...options) {
  execFileSync(program, ["reply", id, ...options], { env, input, windowsHide: true });
}

export function startWait(cwd, session, ...options) {
  const claude = { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: session, AI_AGENT: "claude-code_1-0-0_agent" };
  const more = session ? claude : {};
  const stdio = ["ignore", "pipe", "ignore"];
  const wait = spawn(program, ["wait", ...options], { cwd, env: { ...env, ...more }, stdio, windowsHide: true });
  waits.push(wait);
  return wait;
}

export function writeNote(id, file, line, input) {
  const options = ["note", id, "--file", file, "--line", String(line)];
  return execFileSync(program, options, { env, input, encoding: "utf8", windowsHide: true }).trim();
}

function isUp() {
  return fetch(address).then(
    () => true,
    () => false,
  );
}

function freePort() {
  return new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}
