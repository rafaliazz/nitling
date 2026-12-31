import assert from "node:assert/strict";
import { before, test } from "node:test";
import { address, commit, makeRepo, nitling, openPage, startServer, startWait } from "./setup.mjs";

let repo;
let page;

before(async () => {
  repo = makeRepo("app", { "a.txt": "one\n" });
  commit(repo, { "a.txt": "two\nthree\n" }, "Change");
  await startServer();
  nitling("add", repo, "--base", "main");
  page = await openPage();
  // The clipboard belongs to who runs this test, so the page gets another one.
  await page.addInitScript(() => {
    navigator.clipboard.write = async ([item]) => (window.copied = await (await item.getType("text/plain")).text());
  });
  await page.goto(`${address}#app-feat`);
  await page.locator("main [data-line]").first().waitFor();
});

test("comments that no agent has can be copied, and stay as they are", async () => {
  assert.equal(await copyButton().count(), 0);
  await writeComment(1, "This one is sent");
  await page.keyboard.press("Control+Shift+Enter");
  await page.getByText("Saved your comment.").waitFor();
  await writeComment(2, "This one isn't");

  await copyButton().click();
  await page.getByText("Copied 2 comments. Nothing was sent.").waitFor();
  const copied = await page.evaluate(() => window.copied);
  const [first, second] = copied.split(/Comment . of 2/).slice(1);
  assert.match(first, /File: a\.txt\n[^]*```diff\n\+two\n```\nNew message:\n    This one is sent\n/);
  assert.match(second, /\+three\n```\nNew message:\n    This one isn't\n$/);

  await page.getByText("Not sent yet").waitFor();
  assert.match(nitling("wait", "app-feat"), /Comment 1 of 1\n[^]*This one is sent/);
});

test("the number of comments stays inside its button in a narrow window", async () => {
  await page.setViewportSize({ width: 640, height: 600 });
  const [button, number] = await Promise.all([".send", ".send .count"].map((part) => page.locator(part).boundingBox()));
  assert.ok(button.x + button.width <= 640);
  assert.ok(number.x + number.width < button.x + button.width, `${number.x + number.width} in ${button.x + button.width}`);
  await page.setViewportSize({ width: 1280, height: 720 });
});

test("the page says it when the browser refuses", async () => {
  await page.evaluate(() => (navigator.clipboard.write = () => Promise.reject(new Error("No"))));
  await copyButton().click();
  await page.getByRole("alert").getByText("Not copied. The browser didn't allow it.").waitFor();
});

test("there is nothing to copy for an agent that listens", async () => {
  startWait(repo, "session-one", "app-feat");
  await copyButton().waitFor({ state: "detached" });
  assert.equal(await page.getByText("Not sent yet").count(), 1);
});

function copyButton() {
  return page.getByRole("button", { name: "Copy as text" });
}

async function writeComment(line, text) {
  await page.locator(`main [data-column-number="${line}"][data-line-type="change-addition"]`).click();
  await page.locator("main textarea:focus").waitFor();
  await page.keyboard.type(text);
  await page.keyboard.press("Control+Enter");
  await page.locator(".unsent-comment", { hasText: text }).waitFor();
}
