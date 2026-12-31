import assert from "node:assert/strict";
import { before, test } from "node:test";
import { address, commit, git, makeRepo, nitling, openPage, startServer } from "./setup.mjs";

const fill = (name) => Array.from({ length: 60 }, (_, index) => `// ${name} ${index}\n`).join("");
const money = `${fill("money")}export function tax(price: number) {\n  return price * 0.2;\n}\n`;
const oldMoney = `${fill("money")}export function oldTax(price: number) {\n  return price;\n}\n`;
const shop = (used) =>
  `import { ${used} } from "./money";\n${fill("shop")}export function total(price: number) {\n` +
  `  const sum = price + ${used}(price);\n  JSON.parse('').show(sum);\n  return sum;\n}\n`;
let page;

before(async () => {
  const views = "export class Page { show() {} }\nexport class Window { show() {} }\n";
  const settings = "price: 1\nother: price\n";
  const repo = makeRepo("names", { "money.ts": oldMoney, "shop.ts": shop("oldTax"), "views.ts": views, "a.yml": "" });
  commit(repo, { "money.ts": money, "shop.ts": shop("tax"), "a.yml": settings }, "New tax");
  await startServer();
  nitling("add", repo, "--base", "main");
  page = await openPage();
  page.setDefaultTimeout(5000);
  await page.setViewportSize({ width: 1300, height: 800 });
  await page.goto(`${address}#names-feat`);
  await line("shop.ts", "return sum").waitFor();
});

test("Ctrl+click in the diff goes to the definition, and Back returns to the same spot", async () => {
  await line("shop.ts", "+ tax(price)").scrollIntoViewIfNeeded();
  const before = await top(line("shop.ts", "+ tax(price)"));
  await click(line("shop.ts", "+ tax(price)"), "tax");
  await inCode("export function tax").waitFor();
  assert.match(page.url(), /#names-feat\/code\/money\.ts:61$/);
  await page.goBack();
  assert.equal(await waitForTop(line("shop.ts", "+ tax(price)"), before), before);
});

test("a name made in the same file on the page jumps there and back", async () => {
  const start = line("shop.ts", "return sum");
  await stillBox(start, "sum");
  const before = await page.evaluate(() => scrollY);
  await click(start, "sum");
  await page.waitForFunction((y) => scrollY !== y, before);
  assert.match(page.url(), /#names-feat$/);
  await page.goBack();
  await page.waitForFunction((y) => scrollY === y, before);
});

test("a removed line uses the old commit", async () => {
  await click(line("shop.ts", "+ oldTax(price)"), "oldTax");
  await inCode("export function oldTax").waitFor();
  await page.getByText("The code before the changes").waitFor();
  await page.goBack();
  await line("shop.ts", "return sum").waitFor();
});

test("a guess is a list for the keyboard, and a half-typed comment stays", async () => {
  await line("shop.ts", "return sum").evaluate((row) => row.scrollIntoView({ block: "center" }));
  await page.locator('[data-path="shop.ts"] [data-column-number="65"]').last().click();
  await page.keyboard.type("Half a comm");
  await click(line("shop.ts", ".show(sum)"), "show");
  const options = page.getByRole("option");
  await options.first().waitFor();
  assert.equal(await options.count(), 2);
  await page.keyboard.type("ent");
  assert.equal(await options.count(), 0);
  await click(line("shop.ts", ".show(sum)"), "show");
  await options.first().waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await inCode("class Window").waitFor();
  assert.match(page.url(), /views\.ts:2$/);
  await page.goBack();
  assert.equal(await page.locator('[data-path="shop.ts"] textarea').inputValue(), "Half a comment");
  await page.keyboard.type(", typed on");
  assert.equal(await page.locator('[data-path="shop.ts"] textarea').inputValue(), "Half a comment, typed on");
  await page.getByRole("button", { name: "Cancel" }).click();
});

test("what you do while a name is looked up stops the jump, and no letter is lost", async () => {
  const sentence = "please rename this function";
  let answers = await slowAnswers();
  await click(line("shop.ts", "+ tax(price)"), "tax");
  await page.keyboard.press("n");
  await page.keyboard.press("c");
  await page.keyboard.type(sentence, { delay: 20 });
  await answers();
  assert.match(page.url(), /#names-feat$/);
  assert.equal(await page.locator("main textarea").inputValue(), sentence);
  await page.getByRole("button", { name: "Cancel" }).click();

  answers = await slowAnswers();
  await click(line("shop.ts", "+ tax(price)"), "tax");
  await page.mouse.wheel(0, 40);
  await answers();
  assert.match(page.url(), /#names-feat$/);
});

test("the definition gives its uses, a selected name works with d, other languages use text", async () => {
  await click(line("shop.ts", "export function total"), "total");
  await page.getByText("Made here. Nothing else uses it.").waitFor();
  const name = await stillBox(line("shop.ts", "+ tax(price)"), "tax");
  await page.mouse.dblclick(name.x, name.y);
  await page.keyboard.press("d");
  await inCode("export function tax").waitFor();
  await click(inCode("export function tax"), "tax");
  await page.getByRole("option", { name: "shop.ts:63" }).click();
  await inCode("+ tax(price)").waitFor();
  await page.goBack();
  await inCode("export function tax").waitFor();
  assert.match(page.url(), /money\.ts:61$/);
  await page.keyboard.press("t");
  await click(line("a.yml", "price: 1"), "price");
  await page.getByText("“price” as text").waitFor();
  await page.keyboard.press("Escape");
});

test("the list of places fits in Code, also in a narrow window", async () => {
  for (const [width, height] of [[1120, 800], [700, 400]]) {
    await page.setViewportSize({ width, height });
    await page.goto("about:blank");
    await page.goto(`${address}#names-feat/code/money.ts:61`);
    await click(inCode("export function tax"), "tax");
    const list = page.locator(".place-list");
    await list.waitFor();
    const [box, code] = [await list.boundingBox(), await page.locator(".code-tab").boundingBox()];
    assert.ok(box.x >= 0 && box.x + box.width <= code.x + code.width, `The list ends at ${box.x + box.width}`);
    assert.ok(box.y >= 0 && box.y + box.height <= height, `The list ends at ${box.y + box.height}`);
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize({ width: 1300, height: 800 });
  await page.goto(`${address}#names-feat`);
  await line("shop.ts", "return sum").waitFor();
});

test("Ctrl+press on one name and release on another does nothing", async () => {
  await line("shop.ts", "+ tax(price)").evaluate((row) => row.scrollIntoView({ block: "center" }));
  const from = await stillBox(line("shop.ts", "+ tax(price)"), "sum");
  const to = await wordBox(line("shop.ts", "+ tax(price)"), "tax");
  await page.keyboard.down("ControlOrMeta");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up("ControlOrMeta");
  await page.waitForTimeout(500);
  assert.match(page.url(), /#names-feat$/);
  assert.equal(await page.locator(".name-note, .place-list").count(), 0);
});

test("Forward to a commit that was rewritten doesn't show it as another one", async () => {
  const repo = makeRepo("one", { "a.ts": "" });
  commit(repo, { "m.ts": "export function pay() {}\n", "a.ts": 'import { pay } from "./m";\npay();\n' }, "Pay");
  nitling("add", repo, "--base", "main");
  await page.goto(`${address}#one-feat`);
  await click(line("a.ts", "pay();"), "pay");
  await inCode("export function pay").waitFor();
  await page.goBack();
  commit(repo, { "m.ts": "export function send() {}\n" }, "Send");
  git(repo, "reset", "-q", "--soft", "main");
  git(repo, "commit", "-q", "-m", "Pay better");
  await page.getByRole("button", { name: "Refresh" }).click({ timeout: 15000 });
  await line("m.ts", "function send").waitFor();
  await page.goForward();
  await inCode("function pay").waitFor();
  await page.getByText("a commit that isn't in this branch's list").waitFor();
  await page.getByRole("button", { name: "Show the changed code" }).click();
  await inCode("function send").waitFor();
  assert.equal(await page.getByText("a commit that isn't in this branch's list").count(), 0);
});

test("on a Mac Cmd+click goes to the definition, and Ctrl+click doesn't", async () => {
  page = await page.context().browser().newPage();
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "MacIntel" }));
  await page.goto(`${address}#names-feat`);
  const name = await stillBox(line("shop.ts", "+ tax(price)"), "tax");
  await page.keyboard.down("Control");
  await page.mouse.move(name.x, name.y);
  await page.mouse.click(name.x, name.y);
  await page.keyboard.up("Control");
  await page.waitForTimeout(500);
  assert.match(page.url(), /#names-feat$/);
  assert.equal(await page.locator(".name-line, .name-note, .place-list").count(), 0);

  await click(line("shop.ts", "+ tax(price)"), "tax", "Meta");
  await inCode("export function tax").waitFor();
  await page.keyboard.press("?");
  await page.getByText("Cmd+click").waitFor();
});

async function slowAnswers() {
  await page.reload();
  await line("shop.ts", "return sum").waitFor();
  let asked = 0;
  await page.route("**/code", async (route) => {
    asked += 1;
    await page.waitForTimeout(300);
    await route.continue();
  });
  return async () => {
    let before;
    do {
      before = asked;
      await page.waitForTimeout(600);
    } while (before !== asked);
    assert.ok(asked > 0);
    await page.unroute("**/code");
  };
}

function line(path, words) {
  return page.locator(`main section[data-path="${path}"] [data-line]`, { hasText: words }).last();
}

function inCode(words) {
  return page.locator(".code-view [data-line]", { hasText: words }).first();
}

async function click(row, word, key = "ControlOrMeta") {
  await page.keyboard.down(key);
  let box = await stillBox(row, word);
  await page.mouse.move(box.x, box.y);
  for (let tries = 0; !(await page.locator(".name-line").isVisible()); tries += 1) {
    assert.ok(tries < 20, `${word} can't be clicked`);
    box = await stillBox(row, word);
    await page.mouse.move(box.x + 1, box.y);
  }
  await page.mouse.click(box.x, box.y);
  await page.keyboard.up(key);
}

async function stillBox(row, word) {
  await row.waitFor();
  await row.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    if (top < 180 || bottom > innerHeight - 40) element.scrollIntoView({ block: "center" });
  });
  let last = await wordBox(row, word);
  for (;;) {
    await page.waitForTimeout(60);
    const next = await wordBox(row, word);
    if (next.x === last.x && next.y === last.y) return next;
    last = next;
  }
}

function wordBox(row, word) {
  return row.evaluate((element, word) => {
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const at = new RegExp(`\\b${word}\\b`).exec(texts.currentNode.data)?.index;
      if (at === undefined) continue;
      const range = document.createRange();
      range.setStart(texts.currentNode, at);
      range.setEnd(texts.currentNode, at + word.length);
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    }
  }, word);
}

function top(row) {
  return row.evaluate((element) => element.getBoundingClientRect().top);
}

async function waitForTop(row, wanted) {
  for (let tries = 0; tries < 20 && (await top(row)) !== wanted; tries += 1) await page.waitForTimeout(50);
  return top(row);
}
