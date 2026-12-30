import assert from "node:assert/strict";
import { before, test } from "node:test";
import { address, commit, git, makeRepo, nitling, openPage, startServer, startWait } from "./setup.mjs";

let north;
let south;
let page;
let first;

before(async () => {
  north = makeRepo("north/app", { "a.txt": "one\n" });
  commit(north, { "a.txt": "two\n" }, "Prefill the form");
  south = makeRepo("south/app", { "a.txt": "one\n" });
  commit(south, { "a.txt": "two\n" }, "Sell tickets");

  await startServer();
  nitling("add", north, "--base", "main");
  git(north, "switch", "-q", "-c", "more");
  commit(north, { "a.txt": "three\n" }, "Check the address");
  nitling("add", north, "--base", "main");
  nitling("add", south, "--base", "main");

  first = startWait(north, "session-one", "app-feat");
  startWait(north, "session-one", "app-more", "app-feat-2");
  page = await openPage();
  await page.goto(address);
});

test("each repo says how many sessions listen, and a click shows who", async () => {
  await listeners("1 session listening, app in north").click();
  assert.equal(await openBox().count(), 1);
  await openBox().getByText("Claude Code in app").waitFor();
  await openBox().getByText("Check the address").waitFor();
  await openBox().getByText("Prefill the form").waitFor();
  assert.deepEqual((await openBox().locator("li li").allTextContents()).toSorted(), ["Check the address", "Prefill the form"]);
  assert.ok(!(await page.content()).includes("session-one"));

  await listeners("1 session listening, app in south").click();
  await openBox().getByText("Sell tickets").waitFor();
  assert.equal(await openBox().count(), 1);
});

test("the box closes with Escape and a click elsewhere, and stays inside a small window", async () => {
  await page.keyboard.press("Escape");
  assert.equal(await openBox().count(), 0);
  await listeners("1 session listening, app in north").focus();
  await page.keyboard.press("Enter");
  assert.equal(await openBox().count(), 1);
  await page.setViewportSize({ width: 420, height: 400 });
  const { x, y, width, height } = await openBox().boundingBox();
  assert.ok(x >= 0 && y >= 0 && x + width <= 420 && y + height <= 400, `${x} ${y} ${width} ${height}`);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.mouse.click(1000, 600);
  assert.equal(await openBox().count(), 0);
});

test("an open box follows who comes and who is killed", async () => {
  await listeners("1 session listening, app in north").click();
  first.kill();
  await page.locator('nav a[href="#app-feat"] .listening').waitFor({ state: "detached" });
  assert.deepEqual(await openBox().locator("li li").allTextContents(), ["Check the address"]);

  const second = startWait(north, "session-two", "app-feat", "--as", "<b>Night</b> shift");
  await openBox().getByText("2 sessions listening").waitFor();
  const text = await openBox().locator("li", { hasText: "Prefill the form" }).first().innerText();
  assert.deepEqual(text.split(/\n+/).slice(0, 3), ["<b>Night</b> shift", "Claude Code in app", "Prefill the form"]);
  second.kill();
  await openBox().getByText("1 session listening").waitFor();
  assert.equal(await page.locator('nav a[href="#app-feat"] .listening').count(), 0);
});

test("the picture of a repo never covers a branch, also when the list has to scroll", async () => {
  await page.setViewportSize({ width: 1280, height: 320 });
  const list = page.locator(".branch-list");
  assert.ok(await list.evaluate((nav) => nav.scrollHeight > nav.clientHeight));
  const covered = await list.evaluate((nav) => {
    const boxes = (names) => [...nav.querySelectorAll(names)].map((item) => item.getBoundingClientRect());
    return boxes(".listeners-button, .listeners-count").some((a) =>
      boxes("a > *").some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom),
    );
  });
  assert.equal(covered, false);
});

test("nothing shows above a repo name that stays in view", async () => {
  const gaps = await page.locator(".branch-list").evaluate((nav) => {
    const top = nav.getBoundingClientRect().top + nav.clientTop;
    const found = [];
    for (nav.scrollTop = 0; ; nav.scrollTop += 5) {
      for (const repo of nav.querySelectorAll(".repo")) {
        const [box, name] = [repo, repo.querySelector("h2")].map((item) => item.getBoundingClientRect());
        if (box.top < top && box.bottom > top + 40 && name.top > top) found.push(nav.scrollTop);
      }
      if (nav.scrollTop + nav.clientHeight >= nav.scrollHeight - 1) return found;
    }
  });
  assert.deepEqual(gaps, []);
});

function listeners(name) {
  return page.getByRole("button", { name, exact: true });
}

function openBox() {
  return page.locator(".listeners-box:popover-open");
}
