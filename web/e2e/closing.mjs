import assert from "node:assert/strict";
import { before, test } from "node:test";
import { address, commit, makeRepo, nitling, openPage, startServer, writeNote } from "./setup.mjs";

const lines = Array.from({ length: 60 }, (_, index) => `line ${index + 1}\n`).join("");
let page;
let first;
let second;
let third;

before(async () => {
  const repo = makeRepo("app", { "a.txt": "one\n", "same.txt": lines });
  commit(repo, { "a.txt": lines }, "Change");
  await startServer();
  nitling("add", repo, "--base", "main");
  first = writeNote("app-feat", "a.txt", 5, "First note");
  second = writeNote("app-feat", "a.txt", 10, "Second note");
  third = writeNote("app-feat", "same.txt", 40, "On code that didn't change");
  page = await openPage();
  await page.goto(`${address}#app-feat`);
  await thread(first).waitFor();
});

test("all threads close at once, but not where you are writing, and one click undoes it", async () => {
  nitling("reply", first, "--done");
  await folded(first).locator(".thread-line").click();
  await page.locator(".top-bar h1").hover();
  nitling("reply", third, "--done");
  await folded(third).waitFor();
  assert.equal(await folded(first).count(), 0);
  await thread(second).locator("textarea").fill("Half a repl");
  assert.equal(await closeAll().textContent(), "Close all threads 2");
  await closeAll().press("Enter");
  await part().getByText("Closed 2 threads. 1 stays open, because you are writing there.").waitFor();
  await folded(first).getByText("Closed", { exact: true }).waitFor();
  await folded(third).getByText("Closed", { exact: true }).waitFor();
  assert.equal(await thread(second).locator("textarea").inputValue(), "Half a repl");
  assert.equal(await closeAll().count(), 0);
  assert.ok(await part().evaluate((part) => part === document.activeElement));

  await part().getByRole("button", { name: "Undo" }).press("Enter");
  await closeAll().waitFor();
  await folded(first).getByText("Done", { exact: true }).waitFor();
  assert.equal(await page.locator(".one-line").count(), 2);
  assert.ok(await part().evaluate((part) => part === document.activeElement));
});

test("it asks first when an agent still has to answer, and leaves a comment that isn't sent", async () => {
  await thread(second).locator("textarea").fill("");
  await writeComment(20, "Is this right?");
  await page.keyboard.press("Control+Shift+Enter");
  await page.locator(".thread", { hasText: "Is this right?" }).waitFor();
  await writeComment(30, "Not sent");

  for (const width of [683, 900, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    const height = await rowHeight();
    await closeAll().click();
    await part().getByText("Close 4 threads? 1 still waits for an answer.").waitFor();
    assert.equal(await rowHeight(), height, `at ${width}`);
    assert.ok((await part().boundingBox()).height <= height, `the question fits at ${width}`);
    await page.keyboard.press("Escape");
  }
  assert.equal(await page.locator(".one-line").count(), 2);

  await closeAll().click();
  await part().getByRole("button", { name: "Close them" }).click();
  await part().getByText("Closed 4 threads.").waitFor();
  assert.equal(await page.locator(".one-line").count(), 4);
  assert.equal(await page.locator(".unsent-comment", { hasText: "Not sent" }).count(), 1);
  assert.match(nitling("wait", "app-feat"), /Closed by the reviewer/);
});

test("the answer to a question is open again after undoing", async () => {
  await part().getByRole("button", { name: "Undo" }).click();
  await writeComment(35, "What is this?", "Question");
  await page.locator(".unsent-comment", { hasText: "What is this?" }).getByRole("button", { name: "Send", exact: true }).click();
  const question = page.locator(".thread", { hasText: "What is this?" });
  await question.waitFor();
  nitling("wait", "app-feat");
  nitling("reply", (await question.getAttribute("id")).replace("thread-", ""), "--done");
  await question.getByText("Done", { exact: true }).waitFor();
  await page.locator(".top-bar h1").hover();

  await closeAll().click();
  await part().getByRole("button", { name: "Close them" }).click();
  await page.locator(".one-line", { hasText: "What is this?" }).waitFor();
  await part().getByRole("button", { name: "Undo" }).click();
  await question.getByText("Done", { exact: true }).waitFor();
  await page.locator(".thread:not(.one-line)", { hasText: "What is this?" }).waitFor();
});

test("it says so when nothing could be closed", async () => {
  await closeAll().waitFor();
  await page.route("**/close-all", (route) => route.abort());
  await closeAll().click();
  await part().getByRole("button", { name: "Close them" }).click();
  await part().getByRole("alert").getByText("Nothing was closed. Nitling can't be reached.").waitFor();
  assert.equal(await page.locator(".one-line").count(), 2);
});

test("one thread has the button too, and it stays in its place while you write there", async () => {
  await page.unroute("**/close-all");
  const repo = makeRepo("single", { "a.txt": "one\n" });
  commit(repo, { "a.txt": lines }, "Change");
  nitling("add", repo, "--base", "main");
  const only = writeNote("single-feat", "a.txt", 5, "Only note");
  await page.setViewportSize({ width: 683, height: 720 });
  await page.goto(`${address}#single-feat`);
  await closeAll().waitFor();
  assert.equal(await closeAll().textContent(), "Close all threads 1");
  const height = await rowHeight();
  await thread(only).locator("textarea").fill("Half a repl");
  assert.ok(await closeAll().isDisabled());
  assert.equal(await rowHeight(), height);

  await thread(only).locator("textarea").fill("");
  await closeAll().click();
  await part().getByText("Closed 1 thread.").waitFor();
  assert.equal(await closeAll().count(), 0);
  await part().getByRole("button", { name: "Undo" }).click();
  await closeAll().waitFor();
});

function rowHeight() {
  return page.locator(".review-top").evaluate((row) => row.getBoundingClientRect().height);
}

function part() {
  return page.getByRole("group", { name: "Close all threads" });
}

function closeAll() {
  return page.getByRole("button", { name: "Close all threads" });
}

function thread(id) {
  return page.locator(`[id="thread-${id}"]`);
}

function folded(id) {
  return page.locator(`.one-line[id="thread-${id}"]`);
}

async function writeComment(number, text, kind = "Change") {
  await page.locator(`[data-path="a.txt"] [data-column-number="${number}"][data-line-type="change-addition"]`).click();
  await page.locator("main textarea:focus").waitFor();
  await page.keyboard.type(text);
  await page.locator(".comment").getByLabel(kind).check();
  await page.keyboard.press("Control+Enter");
  await page.locator(".unsent-comment", { hasText: text }).waitFor();
}
