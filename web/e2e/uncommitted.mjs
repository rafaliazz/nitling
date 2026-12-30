import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { address, commit, git, makeRepo, nitling, openPage, startServer } from "./setup.mjs";

test("the page says that work isn't committed yet, until it is", async () => {
  const repo = makeRepo("app", { "a.txt": "one\n" });
  commit(repo, { "a.txt": "two\n" }, "Change");
  await startServer();
  nitling("add", repo, "--base", "main");
  const page = await openPage();
  const line = page.getByText(/committed yet/);
  const looked = () => page.waitForResponse(/uncommitted$/);

  await Promise.all([looked(), page.goto(`${address}#app-feat`)]);
  await page.locator("main [data-line]").first().waitFor();
  assert.equal(await line.count(), 0);

  writeFileSync(join(repo, "a.txt"), "three\n");
  writeFileSync(join(repo, "new.txt"), "new\n");
  await page.reload();
  await line.waitFor();
  assert.equal(await line.innerText(), "2 files aren't committed yet, so you don't see those changes here.");

  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "The rest");
  await line.waitFor({ state: "detached" });
});
