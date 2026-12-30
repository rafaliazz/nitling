import assert from "node:assert/strict";
import { before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { address, commit, makeRepo, nitling, openPage, startServer } from "./setup.mjs";

const sentence = "this is not nice, can you change it to a function, thanks";
let repo;
let page;

before(async () => {
  repo = makeRepo("repo", { "a.txt": text(), "b.txt": text() });
  commit(repo, { "a.txt": text({ 20: "changed" }) }, "Only a");
  commit(repo, { "b.txt": text({ 20: "changed" }) }, "Only b");

  await startServer();
  nitling("add", repo, "--base", "main");
  page = await openPage();
  await page.route("**/diff?*", async (route) => {
    await sleep(500);
    await route.continue();
  });
  await page.goto(address);
});

test("typing goes on in the same comment when new commits are drawn", async () => {
  await page.locator('[data-path="b.txt"] [data-column-number="20"][data-line-type="change-addition"]').click();
  const box = page.locator(".comment textarea");
  await page.keyboard.type("START END");
  commit(repo, { "a.txt": text({ 5: "new", 20: "changed" }) }, "A new commit");
  await page.getByRole("button", { name: "Refresh" }).click();
  await box.click();
  await page.keyboard.press("Home");
  for (let step = 0; step < "START ".length; step += 1) await page.keyboard.press("ArrowRight");
  await typeWhile(() => page.getByText("All 3 commits").waitFor());
  assert.deepEqual(await typedIn(), [`START ${sentence}END`, "b.txt"]);
});

test("typing goes on when the comment moves to the top of the page", async () => {
  const box = page.locator(".comment textarea");
  await box.fill("");
  await page.getByRole("slider", { name: "Last commit to show" }).press("Home");
  await box.click();
  await typeWhile(() => page.getByText("b.txt isn't in this diff.").waitFor());
  assert.deepEqual(await typedIn(), [sentence, "Comments without a file"]);
});

test("typing goes on when Code shows a commit without the file", async () => {
  commit(repo, { "new.txt": text() }, "A new file");
  await page.goto("about:blank");
  await page.goto(`${address}#repo-feat/code/new.txt`);
  const number = page.locator('.code-view [data-column-number="5"]').first();
  await number.waitFor();
  await page.route("**/code", async (route) => {
    await sleep(700);
    await route.continue();
  });
  await page.keyboard.press(",");
  await number.click();
  await typeWhile(() => page.getByText("There is no file new.txt in this commit.").first().waitFor());
  assert.deepEqual(await typedIn(), [sentence, "Code"]);
});

async function typeWhile(redrawn) {
  await Promise.all([page.keyboard.type(sentence, { delay: 40 }), redrawn()]);
}

function typedIn() {
  return page.evaluate(() => {
    const box = document.activeElement;
    return [box.value, box.closest("section")?.getAttribute("aria-label")];
  });
}

function text(changes = {}) {
  return Array.from({ length: 40 }, (_, index) => `${changes[index + 1] ?? "line"} ${index + 1}\n`).join("");
}
