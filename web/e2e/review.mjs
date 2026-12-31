import assert from "node:assert/strict";
import { before, beforeEach, test } from "node:test";
import { address, commit, git, makeRepo, nitling, openPage, startServer, writeNote } from "./setup.mjs";

const block = codeBlock("price");
const goneBlock = codeBlock("customer");
let page;
let stacked;
let many;
let steps;
let six;
let answerDiff;

before(async () => {
  stacked = makeRepo("stacked", { "a.txt": text("a"), "b.txt": text("b") });
  git(stacked, "switch", "-q", "-c", "low");
  commit(stacked, { "b.txt": text("b", { 5: "low" }) }, "Low");
  git(stacked, "switch", "-q", "-c", "high");
  commit(stacked, { "a.txt": text("a", { 20: "high" }) }, "High");
  const other = makeRepo("other", { "z.txt": text("z") });
  commit(other, { "z.txt": text("z", { 3: "changed" }) }, "Other");

  const moved = makeRepo("moved", { "a.js": `${block}${text("a")}`, "b.js": text("b"), "gone.js": goneBlock });
  commit(moved, { "a.js": text("a"), "b.js": `const first = 1;\n${block}${text("b")}${goneBlock}`, "gone.js": null }, "Move");

  const names = ["1.txt", "2.txt", "3.txt", "4.txt", "5.txt"];
  many = makeRepo("many", Object.fromEntries(names.map((name) => [name, text(name)])));
  commit(many, Object.fromEntries(names.map((name) => [name, text(name, { 20: "changed" })])), "Many");

  steps = makeRepo("steps", { "a.txt": text("a") });
  commit(steps, { "a.txt": text("a", { 30: "changed" }) }, "First step");
  commit(steps, { "a.txt": `${text("top").slice(0, 30)}${text("a", { 30: "changed" })}` }, "More on top");
  commit(steps, { "new.txt": text("new") }, "A new file");

  await startServer();
  nitling("add", stacked, "--base", "low");
  nitling("add", other, "--base", "main");
  nitling("add", moved, "--base", "main");
  nitling("add", many, "--base", "main");
  nitling("add", steps, "--base", "main");
  writeNote("many-feat", "5.txt", 20, "Look here");
  page = await openPage();
  await page.route("**/diff?*", (route) => answerDiff(route));
});

beforeEach(() => {
  answerDiff = (route) => route.continue();
});

test("a kept diff can only look good after the server confirmed it", async () => {
  const looksGood = page.locator(".looks-good:enabled");
  const isOff = async () => (await looksGood.count()) === 0;
  let answer;
  await page.goto(`${address}#stacked-high`);
  await looksGood.waitFor();
  await openBranch("other-feat", "z.txt");
  await looksGood.waitFor();

  git(stacked, "branch", "-f", "low", "main");
  answerDiff = (route) => (answer = () => route.continue());
  await openBranch("stacked-high", "a.txt");
  assert.ok(await isOff());
  await waitUntil(() => answer);
  answer();
  await card("b.txt").waitFor();
  await looksGood.waitFor();

  await openBranch("other-feat", "z.txt");
  answerDiff = (route) => route.fulfill({ status: 500, body: "The base is gone." });
  await openBranch("stacked-high", "a.txt");
  await page.getByText("The base is gone.").waitFor();
  assert.ok(await isOff());
});

test("c comments on the block that a link jumped to", async () => {
  await openBranch("moved-feat", "a.js");
  await page.getByRole("button", { name: "Moved to b.js" }).first().click();
  await page.keyboard.press("c");
  assert.equal(await card("b.js").locator(".comment-lines").textContent(), "Comment on new lines 2–9");
  await page.getByRole("button", { name: "Cancel" }).click();
});

test("a link to code from a deleted file goes there", async () => {
  await page.getByRole("button", { name: "Moved from gone.js" }).click();
  const label = card("gone.js").getByRole("button", { name: "Moved to b.js" });
  assert.ok(await label.isVisible());
  assert.ok(await label.evaluate((button) => button === document.activeElement));
});

test("the first a on a fresh Code tab goes to what waits for you", async () => {
  await page.goto("about:blank");
  await page.goto(`${address}#many-feat/code/1.txt`);
  await page.locator(".code-view [data-line]").first().waitFor();
  await page.keyboard.press("a");
  await card("5.txt").locator(".thread:focus").waitFor({ timeout: 5000 });
});

test("a file that didn't change isn't drawn again after Refresh", async () => {
  const rows = (path) => card(path).locator("[data-line]").first();
  const mark = (row) => (row.marked = true);
  const isMarked = (row) => row.marked === true;
  await rows("1.txt").evaluate(mark);
  await rows("5.txt").evaluate(mark);
  commit(many, { "5.txt": text("5.txt", { 20: "changed", 25: "new" }) }, "One more");
  await page.getByRole("button", { name: "Refresh" }).click();
  await page.getByText("All 2 commits").waitFor();
  assert.deepEqual([await rows("1.txt").evaluate(isMarked), await rows("5.txt").evaluate(isMarked)], [true, false]);
});

test("a comment at an older commit in Code goes to the agent with that commit and stays on its line", async () => {
  await page.goto(`${address}#steps-feat`);
  await card("a.txt").locator("[data-line]").first().waitFor();
  await page.keyboard.press("t");
  await page.locator(".file-tree a", { hasText: "a.txt" }).click();
  await page.getByText("Commit 3 of 3, the newest: “A new file”").waitFor();
  await page.keyboard.press(",");
  await page.keyboard.press(",");
  await inCode("Commit 1 of 3: “First step”").waitFor();
  await page.locator('.code-view [data-column-number="20"]').click();
  await page.keyboard.type("Why, here.");
  await page.keyboard.press("Control+Enter");
  await page.keyboard.press("Control+Shift+Enter");
  await page.getByText("Saved your comment.").waitFor();

  const received = nitling("wait", "steps-feat");
  const first = git(steps, "rev-parse", "HEAD~2");
  assert.ok(received.includes(`File: a.txt\nCommit: ${first}\nLines: 20\n`), received);

  const thread = page.locator(".code-view .thread");
  assert.match(await thread.textContent(), /^Comment on line 20/);
  await page.getByRole("button", { name: "Show newest" }).click();
  await thread.getByText("Comment on line 25").waitFor();
  await page.keyboard.press("t");
  await card("a.txt").getByText("Comment on line 25").waitFor();
  assert.equal(await page.locator(".timeline-words").first().textContent(), "All 3 commits");
});

test("Code never goes back to a commit you left, and says when a file isn't there yet", async () => {
  const files = async () => (await page.locator(".file-tree a").allTextContents()).map((name) => name.slice(0, 5));
  const slider = page.getByRole("slider", { name: "Commit to show", exact: true });
  const looksGood = page.getByRole("button", { name: "Looks good" });
  await page.keyboard.press("t");
  await page.locator(".file-tree a", { hasText: "new.txt" }).click();
  await page.locator(".code-view [data-line]", { hasText: "new 1" }).first().waitFor();

  const late = [];
  await page.route("**/code", (route) => late.push(() => route.continue()));
  await slider.press("Home");
  await waitUntil(() => late.length === 2);
  await page.unroute("**/code");
  await slider.press("End");
  late.forEach((send) => send());
  for (let looks = 0; looks < 20; looks += 1) {
    assert.deepEqual(await files(), ["a.txt", "new.t"]);
    await page.waitForTimeout(25);
  }

  await slider.press("Home");
  await page.getByText("There is no file new.txt in this commit.").waitFor();
  await inCode("Commit 1 of 3: “First step”").waitFor();
  assert.deepEqual(await files(), ["a.txt"]);
  assert.equal(await page.locator(".code-tab .problem").count(), 0);

  assert.ok(await looksGood.isDisabled());
  assert.match(await looksGood.getAttribute("title"), /^You're looking at an older commit/);
  await page.getByRole("button", { name: "Show newest" }).click();
  assert.ok(await looksGood.isEnabled());
  await page.keyboard.press(",");
  await page.locator(".looks-good:disabled").waitFor();
  await page.keyboard.press("t");
  await page.locator(".looks-good:enabled").waitFor();
});

test("a comment on a part of the branch doesn't count as a review of all of it", async () => {
  const parts = makeRepo("parts", { "a.txt": text("a"), "b.txt": text("b") });
  commit(parts, { "a.txt": text("a", { 20: "changed" }) }, "Only a");
  commit(parts, { "b.txt": text("b", { 20: "changed" }) }, "Only b");
  nitling("add", parts, "--base", "main");
  await page.goto(`${address}#parts-feat`);
  await card("b.txt").locator("[data-line]").first().waitFor();
  await page.getByRole("slider", { name: "Last commit to show" }).press("Home");
  await card("b.txt").waitFor({ state: "detached" });
  await card("a.txt").locator('[data-column-number="20"]').last().click();
  await page.keyboard.type("Why?");
  await page.keyboard.press("Control+Enter");
  await page.keyboard.press("Control+Shift+Enter");
  await page.getByText("Saved your comment.").waitFor();

  await page.reload();
  await card("b.txt").waitFor();
  assert.equal(await page.locator(".timeline-words").first().textContent(), "All 2 commits");
});

test("the ends of the timeline are on the first and the last commit that you see", async () => {
  const step = (number) => `Step ${number}`;
  six = makeRepo("six", { "0.txt": text("0") });
  for (const number of [1, 2, 3, 4, 5, 6]) commit(six, { [`${number}.txt`]: text(number) }, step(number));
  nitling("add", six, "--base", "main");
  await page.goto(`${address}#six-feat`);
  await card("6.txt").waitFor();

  const withEverything = await colours();
  await drag(6, 4);
  assert.equal(await words(), "4 of 6 commits: from “Step 1” to “Step 4”");
  assert.deepEqual(await seen(), { ends: [1, 4], dots: [1, 2, 3, 4], box: step(4) });
  await page.mouse.up();
  await card("5.txt").waitFor({ state: "detached" });
  assert.equal(await page.locator("main section[data-path]").count(), 4);
  assert.deepEqual(withEverything, await colours());

  await drag(1, 5);
  assert.deepEqual(await seen(), { ends: [4, 5], dots: [4, 5], box: step(5) });
  await page.mouse.up();
  await page.keyboard.press("ArrowRight");
  assert.deepEqual(await seen(), { ends: [4, 6], dots: [4, 5, 6], box: step(6) });

  for (const [to, ends] of [[2, [2, 3]], [5, [3, 5]]]) {
    await page.mouse.click(...(await dot(3)));
    assert.deepEqual(await seen(), { ends: [3, 3], dots: [3], box: step(3) });
    await drag(3, to);
    assert.deepEqual((await seen()).ends, ends);
    assert.equal((await seen()).box, step(to));
    await page.mouse.up();
  }
});

test("a drag stops when a rebase leaves fewer commits", async () => {
  await page.getByRole("button", { name: "Show everything" }).click();
  await page.getByText("All 6 commits").waitFor();
  git(six, "reset", "-q", "--hard", "HEAD~4");
  let send;
  await page.route("**/commits", (route) => (send = () => route.continue()));
  await page.getByRole("button", { name: "Refresh" }).click();
  await waitUntil(() => send);
  await drag(6, 5);
  await page.unroute("**/commits");
  send();
  await page.getByText("All 2 commits").waitFor();
  await page.mouse.up();
  assert.deepEqual(await seen(), { ends: [1, 2], dots: [1, 2], box: undefined });
});

/** The middle of a dot on the timeline. */
async function dot(number) {
  const { x, y, width, height } = await page.locator(".timeline-dot").nth(number - 1).boundingBox();
  return [x + width / 2, y + height / 2];
}

/** Drags from one dot to another, and doesn't let go yet. */
async function drag(from, to) {
  await page.mouse.move(...(await dot(from)));
  await page.mouse.down();
  await page.mouse.move(...(await dot(to)), { steps: 3 });
}

/** What the timeline shows: the dots under both ends, the filled dots, and the commit in the box. */
function seen() {
  return page.evaluate(() => {
    const middle = (part) => part.getBoundingClientRect().x + part.getBoundingClientRect().width / 2;
    const dots = [...document.querySelectorAll(".timeline-dot")];
    const under = (end) => dots.findIndex((dot) => Math.abs(middle(dot) - middle(end)) < 1) + 1;
    return {
      ends: [...document.querySelectorAll(".timeline-handle")].map(under),
      dots: dots.flatMap((dot, index) => (dot.matches(".shown") ? [index + 1] : [])),
      box: document.querySelector(".timeline-hint strong")?.textContent,
    };
  });
}

/** The colours of the line, a chosen dot and an end. */
function colours() {
  const parts = [".timeline-band", ".timeline-dot.shown", ".timeline-handle"];
  return page.evaluate((parts) => parts.map((part) => getComputedStyle(document.querySelector(part)).background), parts);
}

function words() {
  return page.locator(".timeline-words").first().textContent();
}

function inCode(words) {
  return page.locator(".code-tab").getByText(words, { exact: true });
}

async function openBranch(id, path) {
  await page.locator(`nav a[href="#${id}"]`).first().click();
  await card(path).locator("[data-line]").first().waitFor();
}

function card(path) {
  return page.locator(`main section[data-path="${path}"]`);
}

async function waitUntil(isTrue) {
  while (!isTrue()) await page.waitForTimeout(50);
}

function codeBlock(word) {
  const lines = Array.from({ length: 6 }, (_, index) => `  const ${word}${index} = read${index}("${word}");`);
  return [`function ${word}() {`, ...lines, "}", ""].join("\n");
}

function text(name, changes = {}) {
  return Array.from({ length: 40 }, (_, index) => `${changes[index + 1] ?? name} ${index + 1}\n`).join("");
}
