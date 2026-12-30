import assert from "node:assert/strict";
import { test } from "node:test";
import type { Branch, Listener } from "../shared/api.ts";
import { groupByRepo } from "./repos.ts";

const listener = (key: string, since: number, name = ""): Listener =>
  ({ key, since, name, agent: "Claude Code", folder: "app" });

function branch(id: string, repoFolder: string, heard?: Listener | null): Branch {
  const repo = repoFolder.split(/[\\/]/).at(-1)!;
  return { id, repo, repoFolder, listening: heard !== undefined, listener: heard ?? null } as Branch;
}

const group = (...branches: Branch[]) => groupByRepo(branches.map((one) => [one]));

test("repos with the same folder name are told apart by the nearest folder that differs", () => {
  const repos = group(
    branch("a", "C:\\work\\museum\\app"),
    branch("b", "C:\\work\\bakery\\app"),
    branch("c", "/home/bakery/app"),
    branch("d", "/home/shop"),
  );
  assert.deepEqual(
    repos.map(({ name, where }) => [name, where]),
    [["app", "home/bakery"], ["app", "work/bakery"], ["app", "museum"], ["shop", ""]],
  );
});

test("the order stays the same when newer branches come first, and lost branches are last", () => {
  const branches = [branch("b", "/b"), branch("lost", ""), branch("a", "/a")];
  const names = (repos: ReturnType<typeof group>) => repos.map(({ name }) => name);
  assert.deepEqual(names(group(...branches)), ["a", "b", "Other branches"]);
  assert.deepEqual(names(group(...branches.toReversed())), ["a", "b", "Other branches"]);
});

test("a session counts once per repo, and one without a name still counts", () => {
  const [app, shop] = group(
    branch("one", "/app", listener("x", 20)),
    branch("two", "/app", listener("x", 10)),
    branch("old", "/app", null),
    branch("quiet", "/app"),
    branch("other", "/shop", listener("x", 30)),
  );
  assert.deepEqual(
    app.sessions.map(({ name, since, branches }) => [name, since, branches.map(({ id }) => id)]),
    [["Claude Code in app", 10, ["one", "two"]], ["A session without a name", null, ["old"]]],
  );
  assert.equal(shop.sessions.length, 1);
});

test("a session with several names counts once, under the newest", () => {
  const [{ sessions }] = group(
    branch("one", "/app", listener("x", 10)),
    branch("two", "/app", listener("x", 30, "Address form")),
    branch("three", "/app", listener("x", 20, "Checkout")),
  );
  assert.deepEqual(
    sessions.map(({ name, detail, since }) => [name, detail, since]),
    [["Address form", "Claude Code in app", 10]],
  );
});
