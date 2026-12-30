import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDiffFromFile } from "@pierre/diffs";
import { allLines, placeBelow } from "./lines.ts";
import { describeCounts, describeMoves, rowAbove } from "./movedNotes.ts";

const parse = (before: string[] | null, now: string[] | null) => {
  const file = (lines: string[] | null) => lines && { name: "a.ts", contents: `${lines.join("\n")}\n` };
  return parseDiffFromFile(file(before), file(now));
};

test("a note is right above its line, also between removed and added lines and at the top", () => {
  const diffs = [
    parse(["old 1", "old 2", "same 1", "same 2", "old 3"], ["new 1", "same 1", "new 2", "same 2", "new 3", "new 4"]),
    parse(["same 1", "old 1", "old 2"], ["same 1"]),
    parse(null, ["new 1", "new 2"]),
    parse(["old 1", "old 2"], null),
  ];
  for (const diff of diffs) {
    const rows = allLines(diff);
    rows.forEach((row, index) => {
      if (row.old !== null && row.new !== null) return;
      const side = row.new === null ? "deletions" : "additions";
      const top = { side: diff.additionLines.length > 0 ? "additions" : "deletions", lineNumber: 0 };
      const above = index > 0 ? placeBelow([rows[index - 1]]) : top;
      assert.deepEqual(rowAbove(diff, side, (row.new ?? row.old!) - 1), above);
    });
  }
});

test("what changed on the way stays bright and is told on both sides", () => {
  const body = ["const user = findUser(id);", "checkRights(user, order);", "const total = addUp(order);", "save(user, total);", "notify(user, order);", "return total;"];
  const now = ["added first", ...body.filter((_, index) => index !== 1).with(1, "const total = addUp(order, tax);")];
  const moves = describeMoves([
    { path: "src/a.ts", diff: parse([...body, "stays"], ["stays"]) },
    { path: "src/b.ts", diff: parse(null, now) },
  ]);
  const [source, target] = [moves.get("src/a.ts")!, moves.get("src/b.ts")!];
  assert.deepEqual([[...source.quietOld], [...target.quietNew]], [[1, 4, 5, 6], [2, 4, 5, 6]]);
  assert.equal([...source.notes.values()][0].label!.words, "Moved to b.ts, 2 lines changed");
  assert.equal([...target.notes.values()][0].label!.words, "Moved from a.ts, 2 lines changed");
  assert.deepEqual([...target.notes.values()][1].gap!.oldLines, body.slice(1, 3));
  assert.equal(describeCounts({ added: 6, removed: 0 }, target), "2 new, 4 moved here");
  assert.equal(describeCounts({ added: 0, removed: 6 }, source), "2 removed, 4 moved away");
});

test("a removed line right beside a moved block is told", () => {
  const body = ["function pay(order) {", "  const user = findUser(order);", "  checkRights(user, order);", "  save(user, addUp(order));", "}"];
  const told = (before: string[], now: string[]) => {
    const moves = describeMoves([
      { path: "src/a.ts", diff: parse(["stays", ...before, "stays too"], ["stays", "stays too"]) },
      { path: "src/b.ts", diff: parse(null, now) },
    ]);
    const [label] = [...moves.get("src/b.ts")!.notes.values()].map(({ label }) => label!.words);
    return label.replace("Moved from a.ts, ", "");
  };
  const deeper = body.map((line) => `  ${line}`);
  assert.equal(told(body, body), "nothing changed");
  assert.equal(told(["@checkLogin", ...body], body), "a line next to it was removed");
  assert.equal(told(body, body.slice(1)), "a line next to it was removed");
  assert.equal(told([...body, "", "removeAll();"], body), "nothing changed");
  assert.equal(
    told(["if (isOpen) {", ...deeper, "}"], body),
    "indented differently, a line next to it was removed",
  );
});
