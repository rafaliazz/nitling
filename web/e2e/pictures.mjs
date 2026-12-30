import assert from "node:assert/strict";
import { createServer } from "node:http";
import { before, test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { address, commit, makeRepo, nitling, openPage, startServer } from "./setup.mjs";

const reached = [];
let page;
let elsewhere;

before(async () => {
  const outside = createServer((request, response) => {
    if (request.url !== "/open") reached.push(request.url);
    response.setHeader("Content-Type", "image/svg+xml");
    response.end(request.url === "/open" ? hostile() : "");
  }).listen(0, "127.0.0.1");
  await new Promise((ready) => outside.once("listening", ready));
  outside.unref();
  elsewhere = `http://127.0.0.1:${outside.address().port}`;

  const repo = makeRepo("shop", { "logo.png": png(30, 20) });
  commit(repo, {
    "logo.png": png(40, 25),
    "dark one.png": png(50, 25),
    "README.md": `![Our logo](logo.png)

![From outside](${elsewhere}/a.png)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="dark%20one.png">
  <img src="./logo.png" alt="For your theme">
</picture>

![Not there](nothing.png)
`,
    "hostile.svg": hostile(),
    "endless.svg": endless(),
  }, "Pictures");
  await startServer();
  nitling("add", repo, "--base", "main");
  page = await openPage();
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(`${address}#shop-feat`);
});

test("a changed picture shows the old and the new one", async () => {
  const card = page.locator('.file-card[data-path="logo.png"]');
  await card.getByText("Before · 30 × 20 pixels").waitFor();
  await card.getByText("Now · 40 × 25 pixels").waitFor();
  await waitForSize(card.getByRole("img", { name: "Before" }), 30, 20);
  await waitForSize(card.getByRole("img", { name: "Now" }), 40, 25);
});

test("a page shows the pictures of the repo, and describes the others", async () => {
  await page.goto(`${address}#shop-feat/code/README.md`);
  const shown = page.locator(".code-main .markdown-page");
  await waitForSize(shown.getByRole("img", { name: "Our logo" }), 40, 25);
  await waitForSize(shown.getByRole("img", { name: "For your theme" }), 40, 25);
  await shown.getByText("From outside http://").waitFor();
  await shown.getByText("There is no file nothing.png").waitFor();
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await waitForSize(shown.getByRole("img", { name: "For your theme" }), 50, 25);
  assert.deepEqual(reached, []);
});

test("an SVG runs nothing and asks nothing outside, and one that repeats itself endlessly isn't drawn", async () => {
  await page.goto(`${address}#shop-feat/code/hostile.svg`);
  const main = page.locator(".code-main");
  await waitForSize(main.getByRole("img"), 70, 60);
  await main.getByRole("button", { name: "Source" }).click();
  await main.getByText("window.top.hacked").first().waitFor();
  await page.goto(`${address}#shop-feat/code/endless.svg`);
  await main.getByText("can't draw this picture safely").waitFor();
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.deepEqual(reached, []);

  await page.goto(`${elsewhere}/open`);
  assert.equal(await page.evaluate(() => window.hacked), 1, "Opened by itself, this file does run");
  for (let tries = 0; !reached.includes("/image"); tries += 1) {
    assert.ok(tries < 100, "Opened by itself, this file does ask for a picture");
    await page.waitForTimeout(50);
  }
});

/** Waits until this picture is there with its own size. The empty one before it has another size. */
async function waitForSize(image, width, height) {
  const sizeNow = () => image.evaluate((image) => [image.naturalWidth, image.naturalHeight]);
  const expected = [width, height];
  for (let tries = 0; String(await sizeNow()) !== String(expected); tries += 1) {
    if (tries === 100) assert.deepEqual(await sizeNow(), expected);
    await page.waitForTimeout(50);
  }
}

/** An SVG that tries to run a script, and to load something in every way there is. */
function hostile() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="70" height="60" onload="window.top.hacked = 1">
  <style>@import url("${elsewhere}/import"); @font-face { font-family: a; src: url(${elsewhere}/font); }</style>
  <script>window.top.hacked = 1; fetch("${elsewhere}/script");</script>
  <image href="${elsewhere}/image" width="9" height="9"/>
  <use href="${elsewhere}/use#a"/>
  <foreignObject width="50" height="50">
    <div xmlns="http://www.w3.org/1999/xhtml" style="background: url(${elsewhere}/background)">
      <img src="${elsewhere}/img"/><iframe src="${elsewhere}/frame"/>
    </div>
  </foreignObject>
  <text y="20" font-family="a">a</text>
</svg>`;
}

/** Ten elements that repeat ten others, nine times over. */
function endless() {
  const levels = Array.from({ length: 9 }, (_, level) => `<g id="a${level + 1}">${`<use href="#a${level}"/>`.repeat(10)}</g>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect id="a0" width="1" height="1"/>${levels.join("")}</svg>`;
}

/** A black PNG of this size. */
function png(width, height) {
  const size = Buffer.alloc(13);
  size.writeUInt32BE(width);
  size.writeUInt32BE(height, 4);
  size[8] = 8;
  const part = (name, data) => {
    const named = Buffer.concat([Buffer.from(name), data]);
    const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    check.writeUInt32BE(crc32(named));
    return Buffer.concat([length, named, check]);
  };
  const start = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const dots = deflateSync(Buffer.alloc((width + 1) * height));
  return Buffer.concat([start, part("IHDR", size), part("IDAT", dots), part("IEND", Buffer.alloc(0))]);
}
