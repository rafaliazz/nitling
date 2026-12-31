import assert from "node:assert/strict";
import { before, test } from "node:test";
import { address, commit, makeRepo, nitling, openPage, reply, startServer, writeNote } from "./setup.mjs";

let page;
let above;
let typing;

before(async () => {
  const repo = makeRepo("app", { "a.txt": "one\n" });
  const lines = Array.from({ length: 200 }, (_, index) => `line ${index + 1}\n`).join("");
  commit(repo, { "new.txt": lines }, "A long file");
  await startServer();
  nitling("add", repo, "--base", "main");
  above = writeNote("app-feat", "new.txt", 10, "Above");
  typing = writeNote("app-feat", "new.txt", 100, "Beside the typing");
  page = await openPage();
  await page.goto(`${address}#app-feat`);
  await thread(typing).waitFor();
});

test("a comment that is done folds by itself, and what you read stays in its place", async () => {
  await box(typing).click();
  await box(typing).blur();
  const line = page.locator('[data-path="new.txt"] [data-column-number="100"]');
  const top = async () => (await line.boundingBox()).y;
  const before = await top();
  nitling("reply", above, "--done");
  await folded(above).waitFor({ state: "attached" });
  assert.ok(Math.abs((await top()) - before) < 2, `${before} became ${await top()}`);
});

test("it stays open while you are in it, and when you opened it yourself", async () => {
  await box(typing).click();
  nitling("reply", typing, "--done");
  await thread(typing).getByText("Done", { exact: true }).waitFor();
  assert.ok(await box(typing).evaluate((field) => field === document.activeElement));

  await box(typing).blur();
  await folded(above).locator(".thread-line").click();
  const later = writeNote("app-feat", "new.txt", 105, "Something new");
  await thread(later).waitFor();
  await folded(typing).waitFor();
  assert.equal(await folded(above).count(), 0);
});

test("it stays open while the mouse is on it", async () => {
  const pointedAt = writeNote("app-feat", "new.txt", 110, "Under the mouse");
  await thread(pointedAt).hover();
  nitling("reply", pointedAt, "--done");
  await thread(pointedAt).getByText("Done", { exact: true }).waitFor();
  assert.equal(await folded(pointedAt).count(), 0);
  await page.locator(".top-bar h1").hover();
  writeNote("app-feat", "new.txt", 115, "More news");
  await folded(pointedAt).waitFor();
});

test("Send again appears while you are still in the box after Ctrl+Enter", async () => {
  await folded(typing).locator(".thread-line").click();
  await box(typing).click();
  await page.keyboard.type("Please look again");
  await page.keyboard.press("Control+Enter");
  await thread(typing).getByText("Please look again").and(page.locator(".message *")).waitFor();
  nitling("wait", "app-feat");
  await thread(typing).getByRole("button", { name: "Send again" }).waitFor();
  assert.ok(await box(typing).evaluate((field) => field === document.activeElement));
});

test("the answer to a question stays open until you close it, also when the agent is done", async () => {
  await page.locator('[data-path="new.txt"] [data-column-number="120"]').click();
  await page.keyboard.type("Why 120?");
  await page.getByRole("radio", { name: "Question" }).click();
  await page.keyboard.press("Control+Enter");
  await page.getByText("Not sent yet").waitFor();
  await page.keyboard.press("Control+Shift+Enter");
  await page.getByText("Saved your comment.").waitFor();
  const received = JSON.parse(nitling("wait", "--json", "app-feat"));
  const question = received.branches[0].comments.find(({ kind }) => kind === "question").thread;
  await page.locator(".top-bar h1").hover();
  reply(question, "It is the last one.", "--done");
  await thread(question).getByText("Done", { exact: true }).waitFor();
  assert.equal(await folded(question).count(), 0);
  await page.reload();
  await thread(question).getByText("Done", { exact: true }).waitFor();
  assert.equal(await folded(question).count(), 0);
  await thread(question).getByRole("button", { name: "Close" }).click();
  await folded(question).waitFor();
});

test("a comment that was picked up long ago says so when nobody listens", async () => {
  const words = thread(typing).getByText("nobody is listening");
  await box(typing).blur();
  assert.equal(await words.count(), 0);
  await page.clock.setFixedTime(Date.now() + 6 * 60_000);
  await words.waitFor();
  await thread(typing).getByRole("button", { name: "Send again" }).click();
  await thread(typing).getByText("Sent", { exact: true }).waitFor();
  assert.equal(await words.count(), 0);
});

test("a half-written reply is there again after a reload", async () => {
  await box(typing).fill("Half a repl");
  await page.reload();
  await thread(typing).waitFor();
  assert.equal(await box(typing).inputValue(), "Half a repl");
});

function thread(id) {
  return page.locator(`[id="thread-${id}"]`);
}

function folded(id) {
  return page.locator(`.one-line[id="thread-${id}"]`);
}

function box(id) {
  return thread(id).locator("textarea");
}
