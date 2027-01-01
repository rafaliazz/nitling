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

test("Send all, Close all threads and their numbers stay whole in a narrow window, also with wide letters", async () => {
  const wide = makeRepo("wide", { "a.txt": "one\n" });
  commit(wide, { "a.txt": Array.from({ length: 11 }, (_, index) => `line ${index}\n`).join("") }, "First");
  commit(wide, { "b.txt": "b\n" }, "Second");
  nitling("add", wide, "--base", "main");
  await page.goto(`${address}#wide-feat`);
  await page.getByRole("button", { name: "Looks good" }).click();
  await page.getByText("You said it looks good").waitFor();
  commit(wide, { "c.txt": "c\n" }, "Third");
  await page.getByRole("button", { name: "Refresh" }).click();
  await page.getByRole("button", { name: "Show everything" }).click();
  for (let line = 1; line <= 10; line += 1) await writeComment(line, `Comment ${line}.`);
  await writeComment(11, "This one is sent");
  await page.locator(".unsent-comment", { hasText: "This one is sent" }).getByRole("button", { name: "Send", exact: true }).click();
  const closeAll = page.getByRole("button", { name: "Close all threads" });
  await closeAll.waitFor();
  await page.getByRole("slider", { name: "Last commit to show" }).press("ArrowLeft");
  await page.getByText("2 of 3 commits").waitFor();
  await copyButton().waitFor();

  await page.addStyleTag({ content: ':root { font-family: Verdana, "DejaVu Sans", sans-serif; font-size: 17px; }' });
  await page.addStyleTag({ content: ".timeline, .review-top { font-size: 16px; }" });
  for (const width of [640, 683, 900, 1120]) {
    await page.setViewportSize({ width, height: 600 });
    const parts = ".top-bar button, .top-bar a, .top-bar .count, .timeline > button, .review-top button";
    assert.deepEqual(await notWhole(parts), [], `at ${width}`);
    await closeAll.click();
    await page.getByRole("button", { name: "Close them" }).waitFor();
    assert.deepEqual(await notWhole(".asks > *"), [], `the question at ${width}`);
    await page.keyboard.press("Escape");
  }
  await page.addStyleTag({ content: ".top-bar * { letter-spacing: 6px; }" });
  await page.setViewportSize({ width: 640, height: 600 });
  assert.deepEqual(await notWhole(".send, .send .count"), []);
});

/** The parts that stick out of the window, of their row or of their button. The bar at the top can't get higher either. */
function notWhole(parts) {
  return page.evaluate((parts) => {
    const isIn = (part, box) => {
      const [inner, outer] = [part, box].map((element) => element.getBoundingClientRect());
      const isHighEnough = !box.matches(".top-bar") || (inner.top >= outer.top && inner.bottom <= outer.bottom);
      return inner.left >= outer.left && inner.right <= Math.min(outer.right, innerWidth) && isHighEnough;
    };
    const boxOf = (part) => part.parentElement.closest("button, .top-bar, .timeline, .review-top");
    const found = [...document.querySelectorAll(parts)].filter((part) => part.checkVisibility() && !isIn(part, boxOf(part)));
    return found.map((part) => part.textContent);
  }, parts);
}

function copyButton() {
  return page.getByRole("button", { name: "Copy as text" });
}

async function writeComment(line, text) {
  await page.locator(`main [data-path="a.txt"] [data-column-number="${line}"][data-line-type="change-addition"]`).click();
  await page.locator("main textarea:focus").waitFor();
  await page.keyboard.type(text);
  await page.keyboard.press("Control+Enter");
  await page.locator(".unsent-comment", { hasText: text }).waitFor();
}
