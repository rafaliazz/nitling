import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { address, commit, git, makeRepo, nitling, openPage, startServer, writeNote } from "./setup.mjs";

const family = "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}";

let page;

before(async () => {
  const repo = makeRepo("app", { "a.txt": "one\n" });
  commit(repo, { "a.txt": `one\nadmin\u202e\n`, "normal.txt": `\u05e9\u05dc\u05d5\u05dd ${family}\n`, "x.lock": "a\u200bb\n" }, "Change");
  commit(repo, { constructor: "first line\n", toString: "first line\n", ["__proto__"]: "first line\n" }, "Odd names");
  const nginx = "server { listen 80; }\n";
  commit(repo, { "site.conf": nginx, "with.md": `# Title\n\n\`\`\`nginx\n${nginx}\`\`\`\n\nIn **bold**\n` }, "Without colours");
  writeFileSync(join(repo, "target"), "../../secrets");
  const target = git(repo, "hash-object", "-w", "target");
  git(repo, "update-index", "--add", "--cacheinfo", `120000,${target},link`, "--cacheinfo", `160000,${"1".repeat(40)},module`);
  git(repo, "commit", "-q", "-m", "A link");
  await startServer();
  nitling("add", repo, "--base", "main");
  git(repo, "switch", "-q", "-c", "above");
  commit(repo, { constructor: "rewritten here\n" }, "Above");
  nitling("add", repo, "--base", "feat");
  const large = makeRepo("large", { "old.txt": "one\n" });
  commit(large, { "large.txt": "one\ntwo\n" }, "Small");
  git(large, "mv", "old.txt", "new.txt");
  git(large, "commit", "-q", "-m", "Rename");
  nitling("add", large, "--base", "main");
  writeNote("large-feat", "large.txt", 2, "About the second line");
  commit(large, { "large.txt": "one\n".repeat(1_500_000) }, "Large");
  page = await openPage();
  await page.goto(`${address}#app-feat`);
});

test("characters that nobody can see are written out, also in a folded file, and an emoji isn't one", async () => {
  await card("a.txt").getByText("Line 2 admin\\u{202e}").waitFor();
  await card("x.lock").getByText("Line 1 a\\u{200b}b").waitFor();
  assert.equal(await page.getByText("Hidden characters").count(), 2);
});

test("a link says so above its line, and a submodule names its commit", async () => {
  await card("link").getByText("This is a new link.").waitFor();
  await card("link").getByText("../../secrets").waitFor();
  await card("module").getByText(`at commit ${"1".repeat(40)}`).waitFor();
});

test("a file with the name of something in JavaScript is shown in a stack, and in Code", async () => {
  await card("toString").getByText("first line").waitFor();
  await card("constructor").locator("[data-rewritten]").waitFor();
  await card("constructor").getByRole("button", { name: "Open in Code" }).click();
  await page.locator('[data-code-path="constructor"]').getByText("first line").waitFor();
  await page.goBack();
});

test("a file that is too large says that it isn't shown, and a renamed one that nothing changed", async () => {
  await page.goto(`${address}#large-feat`);
  const inList = (name) => page.locator(".changed-files button", { hasText: name });
  await inList("large.txt").getByText("not shown").waitFor();
  assert.match(await inList("new.txt").innerText(), /\+0 -0/);
  await card("large.txt").locator(".line-counts", { hasText: "not shown" }).waitFor();
  await card("large.txt").getByText("No lines of this file are shown here.").waitFor();
  await page.goto(`${address}#app-feat`);
  await card("a.txt").waitFor();
});

test("a language that is left out is plain text, also inside a language that isn't", async () => {
  const colours = (path, text) =>
    card(path)
      .locator("[data-line]", { hasText: text })
      .locator("span")
      .evaluateAll((words) => new Set(words.map((word) => getComputedStyle(word).color)).size);
  await card("site.conf").getByText("server { listen 80; }").waitFor();
  await card("with.md").getByText("server { listen 80; }").waitFor();
  assert.equal(await colours("site.conf", "server"), 1);
  assert.equal(await colours("with.md", "server"), 1);
  assert.ok((await colours("with.md", "bold")) > 1);
});

test("one broken file doesn't hide the others, and one broken branch doesn't hide the list", async () => {
  let broken = { hidden: { count: 1, lines: null } };
  await page.route("**/api/branches/app-feat/diff*", async (route) => {
    const answer = await route.fetch();
    const diff = await answer.json();
    Object.assign(diff.files.find(({ path }) => path === "a.txt"), broken);
    await route.fulfill({ response: answer, json: diff });
  });
  await page.reload();
  await card("a.txt").getByText("This file can't be shown").waitFor();
  await card("toString").getByText("first line").waitFor();

  broken = { newText: 5 };
  await page.reload();
  await page.getByText("This branch can't be shown").waitFor();
  await page.locator('nav a[href="#app-above"]').click();
  await card("constructor").getByText("rewritten here").waitFor();
});

function card(path) {
  return page.locator(`.file-card[data-path="${path}"]`);
}
