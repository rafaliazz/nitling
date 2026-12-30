import assert from "node:assert/strict";
import { before, test } from "node:test";
import { address, commit, makeRepo, nitling, openPage, startServer, writeNote } from "./setup.mjs";

const code = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`);
let page;

before(async () => {
  const repo = makeRepo("app", { "a.txt": "one\n", "code.py": code.join("\n"), "spaces.txt": "one\ntwo\n", "z.py": code.join("\n") });
  const changed = code.with(4, "    line 5").with(24, "changed");
  const files = { "a.txt": "two\n", "code.py": changed.join("\n"), "spaces.txt": "one\n  two\n", "z.py": changed.join("\n") };
  commit(repo, { ...files, "long.txt": "new\n".repeat(150) }, "Change");
  await startServer();
  nitling("add", repo, "--base", "main");
  page = await openPage();
  await page.goto(`${address}#app-feat`);
  await row("two").waitFor();
});

test("the menu works with the keyboard, and Escape goes back to its button", async () => {
  const button = page.getByRole("button", { name: "Settings" });
  await button.focus();
  await page.keyboard.press("Enter");
  await menu().locator("button:focus", { hasText: "Light" }).waitFor();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.documentElement.style.colorScheme), "dark");
  await page.keyboard.press("Escape");
  await menu().waitFor({ state: "hidden" });
  assert.ok(await button.evaluate((element) => element === document.activeElement));
  await page.reload();
  await row("two").waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.style.colorScheme), "dark");
});

test("the menu and the switch above the changes always show the same", async () => {
  const chosen = (place) => place.locator('[aria-pressed="true"]').innerText();
  const both = async () => [
    await chosen(menu().getByRole("group", { name: "Changes" })),
    await chosen(page.getByRole("group", { name: "Show the diff" })),
  ];
  await page.getByRole("button", { name: "Settings" }).click();
  await menu().getByRole("button", { name: "Side by side" }).click();
  await page.locator('[data-path="a.txt"] [data-diff-type="split"]').waitFor();
  assert.deepEqual(await both(), ["Side by side", "Side by side"]);
  await page.keyboard.press("v");
  await page.locator('[data-path="a.txt"] [data-unified]').waitFor();
  assert.deepEqual(await both(), ["Inline", "Inline"]);
});

test("the menu fits a low and narrow window", async () => {
  await page.setViewportSize({ width: 320, height: 150 });
  const { x, y, width, height } = await menu().boundingBox();
  assert.ok(x >= 0 && y >= 0 && x + width <= 320 && y + height <= 150, JSON.stringify({ x, y, width, height }));
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 720 });
});

test("whitespace changes are hidden, the page says so, and gives them back", async () => {
  await number("code.py", 5, "change-deletion").waitFor();
  await hideWhitespace();
  await page.getByText("Whitespace changes are hidden in 3 files.").waitFor();
  assert.equal(await number("code.py", 5, "change-deletion").count(), 0);
  assert.match(await inList("code.py").innerText(), /\+1 -1/);
  assert.match(await inList("spaces.txt").innerText(), /whitespace/);
  await card("spaces.txt").getByText("Only whitespace changed").waitFor();
  await inList("a.txt").click();
  await page.keyboard.press("n");
  await page.keyboard.press("n");
  await page.keyboard.press("c");
  await card("code.py").getByText("Comment on old line 25, new line 25").waitFor();
  await page.getByRole("button", { name: "Cancel" }).click();

  await page.locator('[data-path="z.py"][aria-busy]').waitFor({ state: "attached" });
  await page.keyboard.press("n");
  await page.keyboard.press("n");
  await page.keyboard.press("c");
  await card("z.py").getByText("Comment on old line 25, new line 25").waitFor();
  await page.getByRole("button", { name: "Cancel" }).click();

  await page.reload();
  await page.getByRole("button", { name: "Show them" }).click();
  await number("code.py", 5, "change-deletion").waitFor();
  await number("spaces.txt", 2, "change-deletion").waitFor();
});

test("comments stay at their lines when whitespace is hidden, also on a removed line, and on both sides", async () => {
  await writeComment(number("code.py", 5, "change-deletion"), "About the old line");
  await writeComment(number("code.py", 5, "change-addition"), "About the new line");
  await writeComment(number("spaces.txt", 2, "change-addition"), "About a file with only spaces");
  await inList("a.txt").click();
  await hideWhitespace();
  await page.locator('[data-path="z.py"][aria-busy]').waitFor({ state: "attached" });
  writeNote("app-feat", "z.py", 25, "A note in a file far away");
  await card("z.py").getByText("A note in a file far away").waitFor();
  const unfold = async () => {
    await number("code.py", 5, "change-deletion").waitFor({ state: "detached" });
    await card("code.py").getByText("On lines that are folded now").waitFor();
    await card("code.py").locator("[data-expand-button]").first().click();
    await card("code.py").getByText("On lines that are folded now").waitFor({ state: "detached" });
  };
  await unfold();
  const under = card("code.py").locator("diffs-container");
  await under.getByText("Comment on old line 5").waitFor();
  await under.getByText("Comment on new line 5").waitFor();
  assert.equal(await page.getByText("The lines changed since").count(), 0);
  await card("spaces.txt").getByText("About a file with only spaces").waitFor();
  await page.keyboard.press("v");
  await card("code.py").locator('[data-diff-type="split"]').waitFor();
  const [old, now] = [await leftOf(under.getByText("About the old line")), await leftOf(under.getByText("About the new line"))];
  assert.ok(old < now, `${old} ${now}`);
  await page.keyboard.press("v");
  await card("code.py").locator("[data-unified]").waitFor();

  await writeComment(number("code.py", 5, "context-expanded"), "Written while it is hidden");
  await page.keyboard.press("Control+Shift+Enter");
  await page.getByText("Saved your 4 comments.").waitFor();
  const [{ comments }] = JSON.parse(nitling("wait", "--json", "app-feat")).branches;
  const sent = Object.fromEntries(comments.map(({ newMessages, lines }) => [newMessages[0].text, lines]));
  assert.deepEqual(sent["About the old line"], [{ old: 5, new: null, text: "line 5" }]);
  assert.deepEqual(sent["About the new line"], [{ old: null, new: 5, text: "    line 5" }]);
  assert.deepEqual(sent["Written while it is hidden"], sent["About the new line"]);
});

async function hideWhitespace() {
  await page.getByRole("button", { name: "Settings" }).click();
  await menu().getByLabel("Hide whitespace changes").check();
  await page.keyboard.press("Escape");
}

async function writeComment(number, text) {
  await number.click();
  await page.locator("main textarea:focus").waitFor();
  await page.keyboard.type(text);
  await page.keyboard.press("Control+Enter");
  await page.locator(".unsent-comment", { hasText: text }).waitFor();
}

function card(path) {
  return page.locator(`main .file-card[data-path="${path}"]`);
}

function number(path, line, type) {
  return card(path).locator(`[data-column-number="${line}"][data-line-type="${type}"]`);
}

function inList(path) {
  return page.locator(".changed-files button", { hasText: path });
}

function leftOf(place) {
  return place.evaluate((element) => element.getBoundingClientRect().left);
}

function menu() {
  return page.getByRole("dialog", { name: "Settings" });
}

function row(words) {
  return page.locator('main [data-path="a.txt"] [data-line]', { hasText: words }).first();
}
