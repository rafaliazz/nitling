import assert from "node:assert/strict";
import { before, beforeEach, test } from "node:test";
import { address, commit, makeRepo, nitling, openPage, startServer } from "./setup.mjs";

const lines = (name, count) => Array.from({ length: count }, (_, index) => `${name} ${index + 1}`);
const old = [...lines("start", 20), "old one", "old two", ...lines("middle", 20), "gone", ...lines("end", 30)];
const now = [...lines("start", 20), "new one", "new two", "new three", ...lines("middle", 20), ...lines("end", 30)];
const code = "export function tax() {\n  return 1;\n}\ntax();\n";
const long = (count) => [...lines("top", 10), ...lines(`one of ${count}`, count), ...lines("bottom", 40), ""].join("\n");
let page;

before(async () => {
  const repo = makeRepo("sides", { "a.txt": `${old.join("\n")}\n`, "code.ts": code, "deleted.txt": "one\ntwo\n", "long.txt": long(40) });
  const changed = { "a.txt": `${now.join("\n")}\n`, "code.ts": `const first = 1;\n\n${code}`, "long.txt": long(1) };
  commit(repo, { ...changed, "deleted.txt": null, "added.txt": "one\ntwo\n" }, "Change");
  await startServer();
  nitling("add", repo, "--base", "main");
  page = await openPage();
});

beforeEach(async () => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.goto(`${address}#sides-feat`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await row("unified", "new one").waitFor();
});

test("the switch changes all files, and the choice stays after a reload", async () => {
  await choose("Side by side");
  await row("deletions", "old one").waitFor();
  await row("additions", "new one").waitFor();
  assert.equal(await card("added.txt").locator("[data-diff-type=split]").count(), 0);
  assert.equal(await card("deleted.txt").locator("[data-diff-type=split]").count(), 0);
  await page.reload();
  await row("additions", "new one").waitFor();
  await page.keyboard.press("v");
  await row("unified", "new one").waitFor();
  await page.reload();
  await row("unified", "new one").waitFor();
});

test("a comment on each side goes to the agent with the lines of that side, and the columns stay level", async () => {
  await choose("Side by side");
  await number("deletions", 22).click();
  await typingBox().waitFor();
  await page.keyboard.type("About the old line");
  await page.keyboard.press("Control+Enter");
  await card("a.txt").getByText("Comment on old line 22").waitFor();
  await number("additions", 22).click();
  await typingBox().waitFor();
  await page.keyboard.type("About the new line\n\n\n\n\n\n");
  await waitUntil(async () => (await top("deletions", "middle 1")) === (await top("additions", "middle 1")));
  const [oldBox, newBox] = [await leftOf("Comment on old line 22"), await leftOf("Comment on new line 22")];
  assert.ok(oldBox < newBox);
  await page.keyboard.press("Control+Enter");
  await page.keyboard.press("Control+Shift+Enter");
  await page.getByText("Saved your 2 comments.").waitFor();
  const [{ comments }] = JSON.parse(nitling("wait", "--json", "sides-feat")).branches;
  const sent = comments.map(({ newMessages, lines }) => [newMessages[0].text, lines.map(({ old, new: added, text }) => [old, added, text])]);
  assert.deepEqual(sent, [
    ["About the old line", [[22, null, "old two"]]],
    ["About the new line", [[null, 22, "new two"]]],
  ]);
});

test("n, p and c stop at the same changes in both views", async () => {
  const stops = async () => {
    const seen = [];
    await page.locator(".changed-files button", { hasText: "a.txt" }).click();
    for (const key of ["n", "n", "p"]) {
      await page.keyboard.press(key);
      await page.keyboard.press("c");
      await typingBox().waitFor();
      seen.push(await page.locator(".comment", { has: page.locator("textarea:focus") }).locator(".comment-lines").textContent());
      await page.getByRole("button", { name: "Cancel" }).click();
      await typingBox().waitFor({ state: "detached" });
    }
    return seen;
  };
  const inline = await stops();
  assert.deepEqual(inline, [
    "Comment on old lines 21–22, new lines 21–23",
    "Comment on old line 43",
    "Comment on old lines 21–22, new lines 21–23",
  ]);
  await choose("Side by side");
  await page.reload();
  await row("additions", "new one").waitFor();
  assert.deepEqual(await stops(), inline);
});

test("c finds a change of which you only see the old lines, and unfolded lines can be folded again", async () => {
  await choose("Side by side");
  await page.reload();
  await row("additions", "new one").waitFor();
  const foldAgain = card("long.txt").getByRole("button", { name: "Fold again" });
  assert.equal(await foldAgain.count(), 0);
  await card("long.txt").locator("[data-expand-button]").first().click();
  await foldAgain.click();
  await foldAgain.waitFor({ state: "detached" });
  await card("long.txt").locator('[data-line="20"]').first().evaluate((line) => scrollBy(0, line.getBoundingClientRect().top - 130));
  await page.keyboard.press("c");
  await card("long.txt").getByText("Comment on old lines 11–50, new line 11").waitFor();
});

test("the line you read stays where it is when you switch", async () => {
  await row("unified", "middle 18").evaluate((element) => scrollBy(0, element.getBoundingClientRect().top - 130));
  const before = await top("unified", "middle 18");
  assert.ok(Math.abs(before - 130) < 1);
  for (const side of ["additions", "unified"]) {
    await page.keyboard.press("v");
    await row(side, "middle 18").waitFor();
    await waitUntil(async () => (await top(side, "middle 18")) === before);
  }
});

test("a half-written comment keeps its text, the cursor and its place", async () => {
  const boxTop = () => typingBox().evaluate((box) => Math.round(box.getBoundingClientRect().top));
  await number("unified", 41).click();
  await typingBox().waitFor();
  await page.keyboard.type("Half a comm");
  await choose("Side by side");
  await row("additions", "new one").waitFor();
  await typingBox().waitFor();
  await typingBox().evaluate((box) => scrollBy(0, box.getBoundingClientRect().top - 400));
  const before = await boxTop();
  assert.equal(before, 400);
  await page.setViewportSize({ width: 1000, height: 900 });
  await row("unified", "middle 18").waitFor();
  await waitUntil(async () => (await boxTop()) === before);
  await page.keyboard.type("ent");
  assert.equal(await typingBox().inputValue(), "Half a comment");
});

test("a name on the old side goes to where it was made in the old file", async () => {
  await choose("Side by side");
  const before = card("code.ts").locator("[data-code][data-deletions]");
  await before.locator('[data-line="4"] span', { hasText: /^tax$/ }).last().click({ modifiers: ["ControlOrMeta"] });
  const isMarked = (cell) => getComputedStyle(cell).backgroundImage.includes("gradient");
  await waitUntil(() => before.locator('[data-column-number="1"]').evaluate(isMarked));
});

test("without enough room the diff is inline and says why, also when the left pane gets wider", async () => {
  await choose("Side by side");
  const reason = page.getByText("Too narrow for side by side");
  await row("additions", "new one").waitFor();
  assert.equal(await reason.count(), 0);
  await page.setViewportSize({ width: 1000, height: 900 });
  await reason.waitFor();
  await row("unified", "new one").waitFor();
  await page.setViewportSize({ width: 1500, height: 900 });
  await row("additions", "new one").waitFor();
  await page.getByRole("separator", { name: "Width of the left pane" }).press("End");
  await reason.waitFor();
  await row("unified", "new one").waitFor();
  await page.getByRole("separator", { name: "Width of the left pane" }).press("Home");
  await row("additions", "new one").waitFor();
  assert.equal(await reason.count(), 0);
});

function card(path) {
  return page.locator(`main .file-card[data-path="${path}"]`);
}

function column(side) {
  return card("a.txt").locator(`[data-code][data-${side}]`);
}

function row(side, words) {
  return column(side).locator("[data-line]", { hasText: words }).first();
}

function number(side, line) {
  return column(side).locator(`[data-column-number="${line}"]`).last();
}

function typingBox() {
  return page.locator("main textarea:focus");
}

function choose(name) {
  return page.getByRole("group", { name: "Show the diff" }).getByRole("button", { name, exact: true }).click();
}

function top(side, words) {
  return row(side, words).evaluate((element) => element.getBoundingClientRect().top);
}

function leftOf(words) {
  return card("a.txt").getByText(words).evaluate((element) => element.getBoundingClientRect().left);
}

async function waitUntil(isTrue) {
  for (let tries = 0; !(await isTrue()); tries += 1) {
    assert.ok(tries < 100, `Never true: ${isTrue}`);
    await page.waitForTimeout(50);
  }
}
