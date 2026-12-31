import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { address, commit, makeRepo, nitling, openPage, startServer, writeNote } from "./setup.mjs";

const list = Array.from({ length: 60 }, (_, index) => `Part ${index + 1}\n\n`).join("");
const plan = `# Plan\n\nFirst part\n\n- [ ] one\n- [x] two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n${list}`;
const hostile = `# Title <script>window.hacked = 1</script>

<img src="https://outside.example/a.png" onerror="window.hacked = 1">

![a picture&#8238;](https://outside.example/b.png) &#8238;turned&#xe0041;

[script](javascript:window.hacked=1) [web](https://outside.example/c) [plan](../plan.md) [root](#root)

# root

Hidden\u202e here
`;
const asked = [];
let page;

before(async () => {
  const repo = makeRepo("notes", { "plan.md": plan, "gone.md": "# Gone\n", "code.js": "let a;\n" });
  mkdirSync(join(repo, "docs"));
  const changed = plan.replace("First part", "First part, changed\nin two lines").replace("| 1 | 2 |", "| 1 | 2 |\n| 3 | 4 |");
  commit(repo, { "plan.md": changed, "gone.md": null, "code.js": "let b;\n", "docs/hostile.md": hostile, "docs/deep.md": ">".repeat(100_000) }, "Change");
  await startServer();
  nitling("add", repo, "--base", "main");
  writeNote("notes-feat", "plan.md", 6, "About one");
  page = await openPage();
  page.on("request", (request) => asked.push(request.url()));
  await page.goto(`${address}#notes-feat`);
  await card("plan.md").locator("[data-line]").first().waitFor();
});

test("Changes starts with the diff, and Page marks what is new", async () => {
  assert.equal(await page.locator("main .markdown-page").count(), 0);
  await choose(card("plan.md"), "Page");
  await card("plan.md").locator(".page-part").first().waitFor();
  const marked = await card("plan.md").locator("[data-changed]").evaluateAll((parts) => parts.map((part) => part.dataset.first));
  assert.deepEqual(marked, ["3", "12"]);
  assert.equal(await card("plan.md").locator("[data-line]").count(), 0);
  for (const path of ["gone.md", "code.js"]) {
    await card(path).locator("[data-line]").first().waitFor();
    assert.equal(await switchOf(card(path)).count(), 0);
  }
});

test("an answer is on the page, and a comment from the page goes to the lines of that part", async () => {
  await card("plan.md").locator('[data-first="6"]').getByText("About one").waitFor();
  await page.keyboard.press("a");
  await card("plan.md").locator(".markdown-page .thread:focus").waitFor();

  await card("plan.md").locator('[data-first="3"]').hover();
  await card("plan.md").getByRole("button", { name: "Comment on lines 3–4" }).click();
  await page.keyboard.type("Say more");
  await page.keyboard.press("Control+Enter");
  await card("plan.md").getByRole("button", { name: "Comment on line 12", exact: true }).click();
  await page.keyboard.type("Why this row");
  await page.keyboard.press("Control+Enter");
  await card("plan.md").locator(".row-comments").getByText("Why this row").waitFor();
  await choose(card("plan.md"), "Source");
  await card("plan.md").locator("diffs-container").getByText("Comment on new lines 3–4").waitFor();
  await page.keyboard.press("Control+Shift+Enter");
  await page.getByText("Saved your 2 comments.").waitFor();
  const received = nitling("wait", "notes-feat");
  assert.match(received, /First part, changed\r?\n.*in two lines/);
  assert.match(received, /\| 3 \| 4 \|/);
});

test("n stops at a marked part, and c comments on it", async () => {
  await choose(card("plan.md"), "Page");
  await card("plan.md").locator(".page-part").first().waitFor();
  await page.locator(".changed-files button", { hasText: "plan.md" }).click();
  await page.keyboard.press("n");
  await page.keyboard.press("n");
  await page.keyboard.press("c");
  const box = card("plan.md").locator(".comment", { has: page.locator("textarea:focus") });
  assert.equal(await box.locator(".comment-lines").textContent(), "Comment on new line 12");
  await page.getByRole("button", { name: "Cancel" }).click();
});

test("Code opens the page, a line opens the source, and the choice stays", async () => {
  await page.goto(`${address}#notes-feat/code/plan.md`);
  const main = page.locator(".code-main");
  await main.locator(".markdown-page").getByText("Part 40", { exact: true }).evaluate((part) => part.scrollIntoView());
  await choose(main, "Source");
  await waitUntilOnScreen(main.locator("[data-line]", { hasText: "Part 40" }));
  await choose(main, "Page");
  await waitUntilOnScreen(main.locator(".markdown-page").getByText("Part 40", { exact: true }));

  await page.goto(`${address}#notes-feat/code/plan.md:72`);
  await waitUntilOnScreen(main.locator("[data-line]", { hasText: "Part 30" }));
  assert.equal(await main.locator(".markdown-page").count(), 0);
  await choose(main, "Page");
  await main.locator(".markdown-page").waitFor();
  await choose(main, "Source");
  await page.locator(".file-tree a", { hasText: "code.js" }).click();
  await main.locator("[data-line]", { hasText: "let b" }).waitFor();
  await page.locator(".file-tree a", { hasText: "plan.md" }).click();
  await main.locator("[data-line]", { hasText: "First part" }).waitFor();
  assert.equal(await main.locator(".markdown-page").count(), 0);
});

test("a file that is nested too deep opens as source", async () => {
  await page.goto(`${address}#notes-feat/code/docs/deep.md`);
  const main = page.locator('.code-main[data-code-path="docs/deep.md"]');
  await main.locator("[data-line]").first().waitFor();
  await choose(main, "Page");
  await page.getByText("This file has too many levels inside each other").waitFor();
});

test("a hostile file runs nothing, loads nothing and hides nothing", async () => {
  await page.goto(`${address}#notes-feat/code/docs/hostile.md`);
  const shown = page.locator(".code-main .markdown-page");
  await shown.getByText("Image: a picture\\u{202e} https://outside.example/b.png").waitFor();
  assert.match(await shown.innerText(), /<script>window\.hacked = 1<\/script>/);
  assert.match(await shown.innerText(), /\\u\{202e\}turned\\u\{e0041\}/);
  await page.locator(".code-main").getByText("Hidden characters").waitFor();
  const unsafe = shown.locator("img, script, iframe, picture, [onerror], [id]");
  assert.deepEqual(await unsafe.evaluateAll((all) => all.map(({ outerHTML }) => outerHTML)), []);

  const links = await shown.locator("a").evaluateAll((all) => all.map((link) => [link.getAttribute("href"), link.target, link.rel]));
  assert.deepEqual(links, [
    ["https://outside.example/c", "_blank", "noopener noreferrer"],
    ["#notes-feat/code/plan.md", "", ""],
  ]);
  const before = page.url();
  await shown.getByRole("button", { name: "root", exact: true }).click();
  await shown.locator('[data-heading="root"]:focus').waitFor();
  assert.equal(page.url(), before);
  await shown.getByRole("link", { name: "plan" }).click();
  await page.locator('.code-main[data-code-path="plan.md"]').waitFor();
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.deepEqual(asked.filter((url) => !url.startsWith(address) && !url.startsWith("data:")), []);
});

test("messages are Markdown, an own comment keeps its line ends, and a hostile answer loads nothing", async () => {
  await page.goto(`${address}#notes-feat`);
  const answer = "**Done**, in two steps:\n\n1. one\n2. two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nlet a;\n```";
  const shown = messageOf(writeNote("notes-feat", "code.js", 1, answer));
  await shown.locator("pre").scrollIntoViewIfNeeded();
  await shown.locator("pre span[style]").first().waitFor();
  const marks = await shown.locator("strong, li, th, td, pre").evaluateAll((all) => all.map((mark) => mark.textContent));
  assert.deepEqual(marks, ["Done", "one", "two", "a", "b", "1", "2", "let a;"]);
  await page.locator(".agent-notes").getByText("Done, in two steps:").waitFor();

  await page.getByRole("button", { name: "Comment on the whole branch" }).click();
  await page.locator("main textarea:focus").fill("One **line**\nand another");
  await page.keyboard.press("Control+Enter");
  const own = page.locator(".unsent-comment", { hasText: "and another" });
  assert.equal(await own.locator(".message-text").innerText(), "One line\nand another");
  await own.getByRole("button", { name: "Edit" }).click();
  assert.equal(await page.locator("main textarea:focus").inputValue(), "One **line**\nand another");
  await page.keyboard.press("Control+Enter");

  const unsafe = messageOf(writeNote("notes-feat", "code.js", 1, hostile));
  await unsafe.getByText("Hidden\\u{202e} here").waitFor();
  assert.match(await unsafe.innerText(), /<img src="https:\/\/outside\.example\/a\.png" onerror/);
  assert.equal(await unsafe.locator("img, script, [onerror], [id], [data-heading]").count(), 0);
  assert.deepEqual(await unsafe.locator("a").evaluateAll((all) => all.map(({ href }) => href)), ["https://outside.example/a.png", "https://outside.example/c"]);
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.deepEqual(asked.filter((url) => !url.startsWith(address) && !url.startsWith("data:")), []);
});

function messageOf(thread) {
  return page.locator(`[id="thread-${thread}"] .message-text`);
}

async function waitUntilOnScreen(row) {
  const isOnScreen = (element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return top > 100 && bottom < innerHeight;
  };
  for (let tries = 0; !(await row.evaluate(isOnScreen)); tries += 1) {
    assert.ok(tries < 100, "The line isn't on the screen");
    await page.waitForTimeout(50);
  }
}

function card(path) {
  return page.locator(`main .file-card[data-path="${path}"]`);
}

function switchOf(place) {
  return place.getByRole("group", { name: "Show as" });
}

function choose(place, name) {
  return switchOf(place).getByRole("button", { name }).click();
}
