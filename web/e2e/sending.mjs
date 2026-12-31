import assert from "node:assert/strict";
import { before, test } from "node:test";
import { address, commit, git, makeRepo, nitling, openPage, startServer, startWait } from "./setup.mjs";

let repo;
let page;

before(async () => {
  repo = makeRepo("app", { "a.txt": "one\n" });
  commit(repo, { "b.txt": "b\n" }, "Another change");
  commit(repo, { "a.txt": "1\n2\n3\n4\n5\n6\n" }, "Change");
  await startServer();
  nitling("add", repo, "--base", "main");
  page = await openPage();
  await page.goto(`${address}#app-feat`);
  await line(1).waitFor();
});

test("one comment goes to the agent that waits, and the other stays until you send all", async () => {
  const wait = startWait(repo, "session-one", "app-feat");
  const received = new Promise((resolve) => wait.stdout.once("data", (text) => resolve(String(text))));
  await writeComment(1, "First");
  await writeComment(2, "Second");
  assert.equal(await sendAll().textContent(), "Send all2");

  await unsent("First").getByRole("button", { name: "Send", exact: true }).press("Enter");
  const thread = page.locator(".thread", { hasText: "First" });
  await page.locator(".thread:focus", { hasText: "First" }).waitFor();
  assert.match(await received, /Comment 1 of 1\n[^]*    First\n[^]*wait/);
  await thread.getByText("Picked up").waitFor();
  assert.equal(await unsent("Second").count(), 1);
  assert.equal(await sendAll().textContent(), "Send all1");
  assert.equal(await page.locator(".timeline-mark").count(), 0);

  await sendAll().click();
  await page.locator(".thread", { hasText: "Second" }).waitFor();
  await page.locator(".timeline-mark").waitFor();
  assert.ok(await sendAll().isDisabled());
  const next = nitling("wait", "app-feat");
  assert.ok(next.includes("Second") && !next.includes("First"), next);
});

test("Send now sends what you are writing, also after a rebase", async () => {
  git(repo, "commit", "-q", "--amend", "-m", "Rebased");
  await line(3).click();
  await page.locator("main textarea:focus").waitFor();
  await page.keyboard.type("Third");
  await page.getByRole("button", { name: "Send now" }).click();
  await page.locator(".thread", { hasText: "Third" }).getByText("Sent", { exact: true }).waitFor();
  assert.match(nitling("wait", "app-feat"), /Comment 1 of 1\n[^]*    Third\n/);
});

test("a comment that can't be sent says why, and nothing is sent twice", async () => {
  const requests = [];
  await page.route("**/comments", (route) => requests.push(route));
  await writeComment(4, "Fourth");
  await writeComment(5, "Fifth");
  await unsent("Fourth").getByRole("button", { name: "Send", exact: true }).press("Enter");
  await unsent("Fourth").getByText("Sending…").waitFor();
  assert.equal(await sendAll().textContent(), "Send all1");
  await sendAll().click();
  await unsent("Fifth").getByText("Sending…").waitFor();
  assert.ok(await sendAll().isDisabled());
  assert.deepEqual(requests.map(textsIn), [["Fourth"], ["Fifth"]]);

  await requests[1].continue();
  await page.locator(".thread", { hasText: "Fifth" }).waitFor();
  await requests[0].abort();
  await unsent("Fourth").getByRole("alert").getByText("Not sent, your comment is still here. Nitling can't be reached.").waitFor();
  assert.ok(await unsent("Fourth").getByRole("button", { name: "Send", exact: true }).evaluate((button) => button === document.activeElement));

  await page.unroute("**/comments");
  await unsent("Fourth").getByRole("button", { name: "Send", exact: true }).dblclick();
  await page.locator(".thread", { hasText: "Fourth" }).waitFor();
  assert.equal(nitling("wait", "app-feat").match(/Fourth/g).length, 1);
});

/** The texts of the comments in a request. */
function textsIn(route) {
  return route.request().postDataJSON().comments.map(({ text }) => text);
}

function sendAll() {
  return page.getByRole("button", { name: "Send all" });
}

function unsent(text) {
  return page.locator(".unsent-comment", { hasText: text });
}

function line(number) {
  return page.locator(`[data-path="a.txt"] [data-column-number="${number}"][data-line-type="change-addition"]`);
}

async function writeComment(number, text) {
  await line(number).click();
  await page.locator("main textarea:focus").waitFor();
  await page.keyboard.type(text);
  await page.keyboard.press("Control+Enter");
  await unsent(text).waitFor();
}
