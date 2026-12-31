import assert from "node:assert/strict";
import { before, beforeEach, test } from "node:test";
import { address, commit, makeRepo, nitling, openPage, startServer } from "./setup.mjs";

const lines = (count) => Array.from({ length: count }, (_, index) => `line ${index + 1}\n`).join("");
let page;

before(async () => {
  const repo = makeRepo("drags", { "start.txt": "start\n" });
  commit(repo, { "long.txt": lines(120), "next.txt": lines(60) }, "Change");
  await startServer();
  nitling("add", repo, "--base", "main");
  page = await openPage();
  await page.setViewportSize({ width: 1000, height: 500 });
});

beforeEach(async () => {
  await page.goto("about:blank");
  await page.goto(`${address}#drags-feat`);
  await number(inChanges(), 1).waitFor();
});

test("dragging below the window selects to the last line of the file, and not in the next one", async () => {
  await dragFrom(number(inChanges(), 3), 700);
  await selected(inChanges(), 120).waitFor();
  await page.mouse.up();
  await page.locator("main .comment-lines").waitFor();
  assert.deepEqual(await page.locator("main .comment-lines").allTextContents(), ["Comment on new lines 3–120"]);
});

test("dragging above the box of Code selects to the first line, and you can type right away", async () => {
  await inChanges().getByRole("button", { name: "Open in Code" }).click();
  const code = page.locator(".code-view");
  await number(code, 3).waitFor();
  await code.hover();
  await page.mouse.wheel(0, 10_000);
  await dragFrom(number(code, 110), 5);
  await selected(code, 1).waitFor();
  await page.mouse.up();
  await code.locator("textarea:focus").waitFor();
  assert.deepEqual(await code.locator(".comment-lines").allTextContents(), ["Comment on lines 1–110"]);
});

test("Code ends at the last line of the file, and the whole file has its own button", async () => {
  await page.goto(`${address}#drags-feat/code/next.txt:60`);
  const code = page.locator(".code-main");
  await number(code, 60).click();
  await code.getByText("Comment on line 60").waitFor();
  assert.equal(await number(code, 61).count(), 0);
  await code.getByRole("button", { name: "Comment on the whole file" }).click();
  await code.locator(".comment-lines", { hasText: "Comment on the whole file" }).waitFor();
});

/** Presses on this line and moves the mouse to this height, with some stops on the way like a hand does. */
async function dragFrom(line, height) {
  await line.hover();
  const { x, width } = await line.boundingBox();
  await page.mouse.down();
  await page.mouse.move(x + width / 2, height, { steps: 10 });
}

function inChanges() {
  return page.locator('main .file-card[data-path="long.txt"]');
}

function number(part, line) {
  return part.locator(`[data-column-number="${line}"]`);
}

function selected(part, line) {
  return part.locator(`[data-column-number="${line}"][data-selected-line]`);
}
