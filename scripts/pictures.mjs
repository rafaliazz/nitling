/**
 * Makes all pictures of the documentation again, from made-up projects. Build the page and the program first.
 * `node scripts/pictures.mjs` writes them to docs/pictures, `node scripts/pictures.mjs <folder>` somewhere else.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { address, commit, git, makeRepo, nitling, openPage, reply, startServer, startWait, writeNote } from "../web/e2e/setup.mjs";
import { otherBranches, prefillAfter, prefillBefore, projects } from "./made-up-shop.mjs";
import { makePng } from "./png.mjs";

const folder = resolve(process.argv[2] ?? join(import.meta.dirname, "../docs/pictures"));
const now = Date.UTC(2026, 5, 10, 12, 20);
const minute = 60_000;
const started = Date.now();
const moments = [{ real: 0, story: now }];
const repos = {};
const ids = {};
let total = 0;

/** Says what time it is in the story, in minutes before now. What happens next gets that time on the page. */
function storyTime(minutesAgo) {
  moments.push({ real: Date.now(), story: now - minutesAgo * minute });
}

/**
 * Puts times of the story in an answer of the server, in place of the real ones.
 * A session gets its name as its key, so that it has the same face every time.
 */
function tellStory(text) {
  return text
    .replace(/\b\d{13}\b/g, (time) => {
      if (Number(time) < started) return time;
      return String(moments.findLast(({ real }) => real <= Number(time)).story);
    })
    .replace(/"key":"\w+","name":"([^"]+)"/g, '"key":"$1","name":"$1"');
}

/** Gives the next commits this time. */
function dateCommits(minutesAgo) {
  const date = new Date(now - minutesAgo * minute).toISOString();
  Object.assign(process.env, { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
}

/** Makes commits with their own times, so that they are the same every time. */
function save(repo, commits) {
  for (const [minutesAgo, subject, files] of commits) {
    dateCommits(minutesAgo);
    commit(repo, files, subject);
  }
}

/** Puts the branch of this repo on the page and gives its id. */
function add(repo, base, title) {
  return nitling("add", repo, "--base", base, "--title", title).split(/\r?\n/)[0];
}

/** Lets a session wait for these branches, and gives it time to start. Its comments come later. */
async function listen(repo, session, name, ids) {
  const wait = startWait(repo, session, "--json", "--as", name, ...ids);
  let printed = "";
  wait.stdout.on("data", (text) => (printed += text));
  const comments = new Promise((resolve) => wait.on("close", () => resolve(printed && JSON.parse(printed).branches[0].comments)));
  await sleep(2000);
  return { comments };
}

/** Opens the page as it is in the story: its time, its theme, and faces and a language that don't change. */
async function open(size) {
  const context = await browser.newContext({
    viewport: size,
    deviceScaleFactor: 2,
    colorScheme: "light",
    locale: "en-GB",
    timezoneId: "Europe/Amsterdam",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  await page.clock.setFixedTime(now);
  await page.addInitScript(() => {
    localStorage.setItem("nitling agent looks", '[["Address form", 16], ["VAT rounding", 3]]');
    const asTime = Date.prototype.toLocaleTimeString;
    Date.prototype.toLocaleTimeString = function (_, options) {
      return asTime.call(this, "en-GB", options);
    };
  });
  await page.route("**/api/**", async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: tellStory(await answer.text()) });
  });
  return page;
}

/** Goes to a branch or a place in Code, and waits for the colours of the code. */
async function visit(page, place) {
  await page.goto("about:blank");
  await page.goto(`${address}#${place}`);
  await page.locator(".branch-state strong").waitFor();
  await settle(page);
}

/** Goes to a file in Code, and keeps the commits that you chose in Changes. */
async function openInCode(page, place) {
  await page.evaluate((place) => (location.hash = place), place);
  await settle(page);
}

/** Chooses the theme in the settings menu, and closes that menu with the mouse, so that its button gets no ring. */
async function chooseTheme(page, name) {
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name }).click();
  await page.getByRole("button", { name: "Settings" }).click();
}

/** Takes the mouse away, and waits until nothing moves or loads any more. */
async function settle(page) {
  await page.mouse.move(0, 0);
  await sleep(300);
  await page.waitForFunction(() => !/(^|\n)Loading/.test(document.body.innerText));
  await sleep(700);
}

/** Draws rings and numbers in the blue of the page. A number stands beside its place, so it covers no text. */
async function mark(page, marks) {
  for (const { at, ring = false, number, side = "left", shift = [0, 0], room = 5 } of marks) {
    const box = await at.evaluate((element) => {
      const text = document.createRange();
      text.selectNodeContents(element);
      const { x, y, width, height } = (element.textContent ? text : element).getBoundingClientRect();
      return { x, y, width, height };
    });
    await page.evaluate(
      ({ box, ring, number, side, shift, room }) => {
        const draw = (text, style) => {
          const drawn = document.createElement("div");
          drawn.popover = "manual";
          drawn.className = "picture-mark";
          drawn.textContent = text;
          const plain = { position: "fixed", inset: "auto", margin: "0", padding: "0", boxSizing: "border-box", overflow: "visible", pointerEvents: "none" };
          Object.assign(drawn.style, plain, style);
          document.body.append(drawn);
          drawn.showPopover();
        };
        const { x, y, width, height } = box;
        if (ring) {
          draw("", {
            left: `${x - room}px`, top: `${y - room}px`, width: `${width + 2 * room}px`, height: `${height + 2 * room}px`,
            border: "2px solid #1f6feb", borderRadius: "10px", background: "none",
          });
        }
        if (number) {
          const size = 22;
          const [left, top] = {
            left: [x - size - 6, y + height / 2 - size / 2],
            right: [x + width + 6, y + height / 2 - size / 2],
            above: [x + width / 2 - size / 2, y - size - 6],
            below: [x + width / 2 - size / 2, y + height + 6],
          }[side];
          draw(String(number), {
            left: `${left + shift[0]}px`, top: `${top + shift[1]}px`, width: `${size}px`, height: `${size}px`, border: "0", borderRadius: "50%",
            background: "#1f6feb", color: "white", font: `600 13px/${size}px "Segoe UI", system-ui, sans-serif`, textAlign: "center",
          });
        }
      },
      { box, ring, number, side, shift, room },
    );
  }
}

/** The middle of a place in the window. */
async function middle(place) {
  const { x, y, width, height } = await place.boundingBox();
  return { x: x + width / 2, y: y + height / 2 };
}

/** Drags both ends of the timeline, with a drawn mouse, and gives a picture of every step. */
async function dragTimeline() {
  const frames = [];
  const clip = { ...(await cut(page, bar, strip)), height: 440 };
  const film = async (time) => frames.push({ file: await page.screenshot({ clip, animations: "disabled" }), time });
  const drawMouse = ({ x, y }) =>
    page.evaluate(([x, y]) => {
      const mouse = document.querySelector("#picture-mouse") ?? document.body.appendChild(document.createElement("div"));
      mouse.id = "picture-mouse";
      mouse.style = `position: fixed; left: ${x}px; top: ${y}px; z-index: 99; pointer-events: none`;
      mouse.innerHTML = '<svg width="20" height="24"><path d="M1 1v17l4.5-4 3 7 3-1.3-3-7h6z" fill="#fff" stroke="#000" stroke-width="1.3"/></svg>';
    }, [x, y]);
  const drag = async (handle, numbers, inward) => {
    const start = await middle(handle);
    await page.mouse.move(start.x, start.y);
    await drawMouse(start);
    await film(700);
    await page.mouse.down();
    for (const number of numbers) {
      const [left, right] = [await middle(dot(number)), await middle(dot(number + 1))];
      const at = { x: (left.x + right.x) / 2 + inward, y: start.y };
      await page.mouse.move(at.x, at.y);
      await drawMouse(at);
      await film(220);
    }
    await page.mouse.up();
    await settle(page);
    await film(1500);
  };
  await film(900);
  await drag(handles.last(), [8, 7, 6, 5, 4], -2);
  await drag(handles.first(), [1, 2], 2);
  frames.at(-1).time = 3000;
  await page.evaluate(() => document.querySelector("#picture-mouse").remove());
  return frames;
}

/** Takes the marks away again. */
function unmark(page) {
  return page.evaluate(() => document.querySelectorAll(".picture-mark").forEach((drawn) => drawn.remove()));
}

/** The part of the window from the top of one place to the bottom of another, as wide as the middle column. */
async function cut(page, first, last, room = 8, roomAbove = room) {
  const [top, bottom, sides] = await Promise.all([first, last, page.locator("main:visible")].map((place) => place.boundingBox()));
  const y = Math.max(0, Math.round(top.y - roomAbove));
  const end = Math.min(page.viewportSize().height, Math.round(bottom.y + bottom.height + room));
  return { x: Math.round(sides.x), y, width: Math.round(sides.width), height: end - y };
}

/** Writes one picture and says how large it is. */
function write(name, frames) {
  const picture = makePng(frames);
  writeFileSync(join(folder, `${name}.png`), picture);
  total += picture.length;
  console.log(`${name}.png, ${Math.round(picture.length / 1024)} KB`);
}

/** Takes a picture of a part of the page, or of the whole window. */
async function shoot(page, name, clip, marks = []) {
  await mark(page, marks);
  write(name, [{ file: await page.screenshot({ clip, animations: "disabled" }) }]);
  await unmark(page);
}

mkdirSync(folder, { recursive: true });
await startServer();
const browser = (await openPage()).context().browser();

dateCommits(9000);
for (const [name, files] of Object.entries(projects)) {
  repos[name] = makeRepo(name, files);
  git(repos[name], "branch", "-q", "-m", "feat", "start");
}
const shop = repos.webshop;
const form = "src/checkout/AddressForm.tsx";

// The agent made six commits, and you write two comments.
git(shop, "switch", "-q", "-c", "feat/prefill-form", "main");
save(shop, prefillBefore);
storyTime(86);
const prefill = add(shop, "main", "Fill in the last address");
const { comments } = await listen(shop, "session-address", "Address form", [prefill]);

const page = await open({ width: 1120, height: 900 });
const card = (path) => page.locator(`.file-card[data-path="${path}"]`);
const bar = page.locator(".top-bar");
const strip = page.locator("section.timeline:visible");
const handles = page.locator(".timeline-handle:visible");
const reviewMark = page.locator(".timeline-mark:visible");
const dot = (number) => page.locator(".timeline-dot:visible").nth(number - 1);
const button = (name) => page.getByRole("button", { name, exact: true });

/** The number beside the last line with this text. */
async function numberOf(path, text) {
  const line = await card(path).locator("[data-line]", { hasText: text }).last().getAttribute("data-line");
  return card(path).locator(`[data-column-number="${line}"]`).last();
}

/** Opens a comment on a line and writes it. */
async function writeComment(path, line, text, kind) {
  await (await numberOf(path, line)).click();
  if (kind) await page.getByLabel(kind).check();
  await page.locator(".comment textarea").fill(text);
}

/** Scrolls until this place is at this height in the window. */
async function scrollTo(place, height) {
  const { y } = await place.boundingBox();
  await page.evaluate((by) => window.scrollBy({ top: by, behavior: "instant" }), y - height);
  await sleep(300);
}

await page.clock.setFixedTime(now - 46 * minute);
await visit(page, prefill);
await writeComment(form, "lastAddress() ??", "What happens when the stored address is from an older version and has no city?", "Question");
await settle(page);
await shoot(page, "comment-writing", await cut(page, await numberOf(form, "export function AddressForm"), page.locator(".comment"), 8, 0));
await button("Add comment").click();
await writeComment(form, "address of your last order", "Some people order for somebody else. Can they empty the form?");
await button("Add comment").click();
storyTime(47);
await page.keyboard.press("Control+Shift+Enter");
await page.getByText("Picked up").nth(1).waitFor();
await settle(page);
await scrollTo(page.locator(".review-top"), 100);
await shoot(page, "timeline-parts", await cut(page, bar, page.locator(".thread").first(), 10), [
  { at: handles.first(), number: 1, side: "below" },
  { at: dot(3), number: 2, side: "below", shift: [0, 5] },
  { at: handles.last(), number: 1, side: "below" },
  { at: reviewMark, number: 3, side: "above" },
]);

// The agent answers, and makes three more commits.
storyTime(46);
const [question, change] = await comments;
save(shop, prefillAfter);
storyTime(20);
reply(question.thread, "The form showed an empty city, and nothing said why. Now an address that misses a part isn't used, and the form starts empty.");
reply(change.thread, "Yes, there is a button `Use another address` now. It empties the form.", "--done");
await page.clock.setFixedTime(now);
await button("Refresh").click();
await settle(page);
await scrollTo(page.locator(".review-top"), 100);
await shoot(page, "timeline-since", await cut(page, bar, page.locator(".thread").nth(1)), [
  { at: page.locator(".timeline-words:visible"), ring: true },
]);

// The other branches, and two sessions that listen.
for (const { project, name, from, title, commits } of otherBranches) {
  const repo = repos[project];
  git(repo, "switch", "-q", "-c", name, from);
  save(repo, commits);
  storyTime(commits.at(-1)[0] - 1);
  ids[name] = add(repo, from, title);
}
storyTime(50);
const vat = ids["fix/vat-rounding"];
writeNote(vat, "src/cart/total.ts", 5, "Older orders were rounded once, over the whole order. Their total can differ by a cent, so I left them as they are.");
await listen(shop, "session-vat", "VAT rounding", [vat]);
storyTime(16);
await listen(shop, "session-address", "Address form", [prefill, ids["feat/check-postcode"], ids["feat/better-mistakes"]]);

/** Shows all commits of the branch, and goes back to the top. */
async function showEverything(page) {
  await page.getByRole("button", { name: "Show everything" }).click();
  await settle(page);
  await page.evaluate(() => window.scrollTo(0, 0));
}

// The pictures of the whole page.
const wide = await open({ width: 1240, height: 900 });
await visit(wide, prefill);
await showEverything(wide);
await shoot(wide, "page-light");
await shoot(wide, "overview", undefined, [
  { at: wide.locator(".branch-state strong"), number: 1, side: "right" },
  { at: wide.getByText("webshop", { exact: true }), number: 2, side: "right" },
  { at: wide.getByText("Files", { exact: true }), number: 3, side: "right" },
  { at: wide.locator(".top-bar").getByText("Changes", { exact: true }), number: 4, shift: [-8, 0] },
  { at: wide.locator(".timeline-words"), number: 5, side: "right" },
  { at: wide.locator(`.file-card[data-path="${form}"] .file-header`).getByText("AddressForm.tsx"), number: 6, side: "right" },
  { at: wide.locator(".thread").first().getByText("Question on"), number: 7, side: "right" },
]);
await chooseTheme(wide, "Dark");
await settle(wide);
await shoot(wide, "page-dark");
await chooseTheme(wide, "Light");
await openInCode(wide, `${prefill}/code/${form}`);
await shoot(wide, "code-tab");

await visit(wide, ids["feat/better-mistakes"]);
await wide.getByRole("button", { name: "Side by side" }).click();
await settle(wide);
await shoot(wide, "side-by-side", await cut(wide, wide.locator(".review-top"), wide.locator(".file-card")), [
  { at: wide.getByRole("button", { name: "Side by side" }), ring: true, room: 7 },
]);
await wide.unrouteAll({ behavior: "ignoreErrors" });
await wide.close();

await visit(page, prefill);
await showEverything(page);
await scrollTo(page.locator(".thread").first(), 300);
await shoot(page, "comment-and-answer", await cut(page, await numberOf(form, "export function AddressForm"), page.locator(".thread").first(), 8, 0));
await page.locator(".thread").first().getByRole("button", { name: "Close" }).click();
await settle(page);

// Dragging the ends of the timeline, and one commit.
await scrollTo(page.locator(".review-top"), 100);
write("timeline-drag", await dragTimeline());
await showEverything(page);
const eighth = await middle(dot(8));
await page.mouse.click(eighth.x, eighth.y);
await settle(page);
await page.mouse.move(eighth.x, eighth.y);
await shoot(page, "timeline-one", await cut(page, bar, page.locator(".thread").nth(1)));

// The same line in Code, at the newest commit and at the second one.
await showEverything(page);
await openInCode(page, `${prefill}/code/src/checkout/Checkout.tsx`);
const codeTab = { x: 292, y: 0, width: 828, height: 460 };
await shoot(page, "timeline-code-newest", codeTab);
await page.getByPlaceholder("Search files and code").fill("lastAddress");
await settle(page);
await shoot(page, "code-search", codeTab);
await page.getByPlaceholder("Search files and code").fill("");
const second = await middle(dot(2));
await page.mouse.click(second.x, second.y);
await settle(page);
await shoot(page, "timeline-code-older", codeTab);

// Where a name is used.
await visit(page, `${prefill}/code/src/checkout/lastAddress.ts`);
const name = page.locator(".code-view [data-line]", { hasText: "export function lastAddress" }).locator("span", { hasText: /^\s*lastAddress$/ });
await name.last().click({ modifiers: ["ControlOrMeta"] });
await page.locator(".place-list").waitFor();
await shoot(page, "go-to-definition", { ...codeTab, ...(await cut(page, page.locator(".code-side"), page.locator(".place-list"), 3)), width: 828 });

// A Markdown file as a page, with a comment on a row of its table.
await visit(page, prefill);
const readme = card("src/checkout/README.md");
await readme.getByRole("button", { name: "Page", exact: true }).click();
await settle(page);
await scrollTo(readme, 160);
await readme.locator('[data-first="13"]').hover();
await readme.getByRole("button", { name: "Comment on line 13", exact: true }).click();
await page.locator(".comment textarea").fill("Can we say why it is empty? Otherwise people think that we lost their address.");
await settle(page);
await shoot(page, "markdown-page", await cut(page, readme, readme));
await button("Cancel").click();

// Moved code, a note, a branch higher up, and who is listening.
await visit(page, vat);
await shoot(page, "moved-code", await cut(page, card("src/cart/discount.ts"), card("src/cart/discount.ts")));
await scrollTo(card("src/cart/total.ts"), 160);
await shoot(page, "agent-note", await cut(page, card("src/cart/total.ts"), page.locator(".thread").first()));
await visit(page, ids["feat/check-postcode"]);
await shoot(page, "rewritten", await cut(page, card("src/checkout/postcode.ts"), card("src/checkout/postcode.ts")));
await page.locator(".listeners-button").last().click();
await settle(page);
const listeners = await page.locator(".listeners-box:popover-open").boundingBox();
const repoBoxes = await cut(page, page.locator(".repo").nth(1), page.locator(".repo").last(), 14, 4);
await shoot(page, "branches", { ...repoBoxes, x: 0, width: Math.round(listeners.x + listeners.width + 14) });

// It looks good.
await visit(page, prefill);
await page.locator(".thread").nth(1).getByRole("button", { name: "Close" }).click();
await settle(page);
await button("Looks good").click();
await settle(page);
await shoot(page, "looks-good", { x: 0, y: 0, width: 1120, height: 96 });

console.log(`${Math.round(total / 1024)} KB together`);
await page.unrouteAll({ behavior: "ignoreErrors" });
await browser.close();
nitling("stop");
process.exit(0);
