import assert from "node:assert/strict";
import { before, test } from "node:test";
import { address, commit, git, makeRepo, nitling, openPage, startServer } from "./setup.mjs";

const names = Array.from({ length: 12 }, (_, index) => `file${index}.txt`);
let page;

before(async () => {
  const repo = makeRepo("app", Object.fromEntries(names.map((name) => [name, "one\ntwo\n"])));
  commit(repo, Object.fromEntries(names.map((name) => [name, "one\nthree\n"])), "Change them all");
  await startServer();
  nitling("add", repo, "--base", "main");
  page = await openPage();
  await openAgain();
});

test("the line above the files moves, stays after a reload, and a double click makes it automatic", async () => {
  const automatic = await sizeOf(".branch-list", "height");
  await drag("branches-height", 0, 150);
  assert.equal(await sizeOf(".branch-list", "height"), automatic + 150);
  await openAgain();
  assert.equal(await sizeOf(".branch-list", "height"), automatic + 150);

  await drag("branches-height", 0, 2000);
  assert.ok((await sizeOf(".side-files", "height")) >= 80);
  await drag("branches-height", 0, -2000);
  assert.ok((await sizeOf(".branch-list", "height")) >= 80);

  await edge("branches-height").dblclick();
  assert.equal(await sizeOf(".branch-list", "height"), automatic);
  await openAgain();
  assert.equal(await sizeOf(".branch-list", "height"), automatic);
});

test("the left pane gets wider while you write, and always leaves room for the diff", async () => {
  await page.locator('[data-path="file0.txt"] [data-column-number="2"][data-line-type="change-addition"]').click();
  await page.keyboard.type("Why ");
  await drag("side-width", 100, 60);
  await page.keyboard.type("three?");
  assert.equal(await page.locator(".comment textarea").inputValue(), "Why three?");
  assert.equal(await page.evaluate(() => getSelection().toString()), "");
  assert.equal(await sizeOf(".side", "width"), 392);

  await drag("side-width", 2000, 0);
  assert.equal(await sizeOf("main", "width"), 480);
  await page.setViewportSize({ width: 900, height: 720 });
  await waitForWidth(420);
  await page.setViewportSize({ width: 1280, height: 720 });
  await waitForWidth(800);
  await drag("side-width", -2000, 0);
  assert.equal(await sizeOf(".side", "width"), 230);
});

test("the arrow keys move a line and Enter makes it automatic, also when nothing can be stored", async () => {
  await page.addInitScript(() => {
    for (const name of ["getItem", "setItem", "removeItem"]) {
      const usual = Storage.prototype[name];
      Storage.prototype[name] = function (key, ...value) {
        if (/ (width|height)$|-(width|height)$/.test(key)) throw new Error("blocked");
        return usual.call(this, key, ...value);
      };
    }
  });
  await openAgain();
  const line = page.getByRole("separator", { name: "Width of the left pane" });
  const before = Number(await line.getAttribute("aria-valuenow"));
  await line.focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await sizeOf(".side", "width"), 308);
  assert.ok(Number(await line.getAttribute("aria-valuenow")) > before);
  await page.keyboard.press("Enter");
  assert.equal(await sizeOf(".side", "width"), 292);
});

test("the files beside the code have the same line, and Code stays beside the left pane", async () => {
  await page.keyboard.press("t");
  await page.locator(".file-tree a").first().waitFor();
  const before = await sizeOf(".code-side", "width");
  await drag("tree-width", 60, 0);
  assert.equal(await sizeOf(".code-side", "width"), before + 60);
  await drag("side-width", 50, 0);
  const [side, code] = [await page.locator(".side").boundingBox(), await page.locator(".code-tab").boundingBox()];
  assert.equal(code.x, side.width);
});

test("everything fits at 200% zoom on a small laptop, in Changes and in Code", async () => {
  await page.setViewportSize({ width: 683, height: 384 });
  await openAgain();
  const fits = async () => {
    const { x, width } = await page.locator(".send").boundingBox();
    assert.ok(x + width <= 683, `Send ends at ${x + width}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };
  await fits();
  await page.locator(".file-card").getByRole("button", { name: "Open in Code" }).first().click();
  await page.locator(".code-view [data-line]").first().waitFor();
  await fits();
  assert.ok((await sizeOf(".code-view", "height")) > 150);
  await page.keyboard.press("?");
  const { y, height } = await page.locator("dialog").boundingBox();
  assert.ok(y + height <= 384);
});

test("the + for a whole file in Code stays behind the name, also of a long path in a narrow window", async () => {
  const long = "a/folder/with/a/very/long/path/that/does/not/fit/beside/the/buttons/plan.md";
  const paths = makeRepo("paths", { "short.md": "# Plan\n", [long]: "# Plan\n" });
  commit(paths, { "short.md": "# Plan 2\n" }, "Change");
  nitling("add", paths, "--base", "main");
  const plus = page.getByRole("button", { name: "Comment on the whole file" });
  await page.goto("about:blank");
  for (const width of [1240, 683]) {
    await page.setViewportSize({ width, height: 600 });
    for (const path of ["short.md", long]) {
      await page.goto(`${address}#paths-feat/code/${path}`);
      await page.locator(".code-name h2", { hasText: path }).waitFor();
      await plus.waitFor();
      const [main, folder, name, button] = await Promise.all(
        [page.locator(".code-main"), ...(await page.locator(".code-name h2 span").all()), plus].map((part) => part.boundingBox()),
      );
      const gap = button.x - (name.x + name.width);
      assert.ok(gap >= 0 && gap < 6, `${gap} px behind ${path} at ${width}`);
      assert.ok(button.width >= 24 && button.height >= 24);
      assert.ok(button.x + button.width <= main.x + main.width);
      assert.ok(button.y < name.y + name.height && name.y < button.y + button.height && folder.height <= 24);
      await page.getByRole("link", { name: "Back to changes" }).focus();
      await page.keyboard.press("Tab");
      assert.ok(await plus.evaluate((button) => button === document.activeElement));
    }
  }
});

test("the row of a stack stays one line, and its hint goes away first", async () => {
  const repo = makeRepo("stack", { "a.txt": "one\n" });
  for (const [name, below] of [["feat", "main"], ["second", "feat"], ["third", "second"]]) {
    if (name !== "feat") git(repo, "switch", "-q", "-c", name);
    commit(repo, { "a.txt": `${name}\n` }, name);
    nitling("add", repo, "--base", below);
  }
  await page.setViewportSize({ width: 1500, height: 800 });
  await page.goto(`${address}#stack-second`);
  await page.getByText("2 of 3 in this stack").waitFor();
  const hint = page.locator(".drag-hint");
  await hint.waitFor();
  const isShown = () =>
    hint.evaluate((box) => {
      const words = document.createRange();
      words.selectNodeContents(box);
      return words.getBoundingClientRect().top < box.getBoundingClientRect().bottom;
    });
  assert.ok(await isShown());
  await page.setViewportSize({ width: 1120, height: 800 });
  assert.equal(await isShown(), false);
  assert.equal(await sizeOf(".review-top", "height"), 28);
  assert.ok((await sizeOf(".stack-line", "height")) < 28);
});

async function openAgain() {
  await page.goto("about:blank");
  await page.goto(`${address}#app-feat`);
  await page.locator(".changed-files button").first().waitFor();
}

async function drag(name, right, down) {
  const { x, y, width, height } = await edge(name).boundingBox();
  const [startX, startY] = [x + width / 2, y + height / 2];
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + right, startY + down, { steps: 5 });
  await page.mouse.up();
}

function edge(name) {
  return page.locator(`.pane-edge.${name}`);
}

async function sizeOf(name, side) {
  return Math.round((await page.locator(name).first().boundingBox())[side]);
}

function waitForWidth(width) {
  return page.waitForFunction((wanted) => document.querySelector(".side").offsetWidth === wanted, width, { timeout: 5000 });
}
