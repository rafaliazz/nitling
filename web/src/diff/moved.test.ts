import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDiffFromFile } from "@pierre/diffs";
import { findMoves } from "./moved.ts";

const rest = Array.from({ length: 12 }, (_, index) => `const setting${index} = "stays ${index}";`);
const body = [
  "function readTotal(order) {",
  "  const prices = order.lines.map(findPrice);",
  "  lock.acquire(order.id);",
  "  const total = prices.reduce(addUp, 0);",
  "  audit.write(order.id, total);",
  "  lock.release(order.id);",
  "  return roundToCents(total);",
  "}",
];

type Text = string[] | null;

function movesIn(...files: [path: string, before: Text, now: Text, oldPath?: string][]) {
  const text = (lines: Text, name: string) => lines && { name, contents: `${lines.join("\n")}\n` };
  return findMoves(
    files.map(([path, before, now, oldPath]) => ({
      path,
      diff: parseDiffFromFile(text(before, oldPath ?? path), text(now, path), { preferredDiffLib: "@pierre/patches" }),
    })),
  );
}

const movedAs = (now: string[], before = body) =>
  movesIn(["a.ts", [...rest, ...before], rest], ["b.ts", null, now]);

test("a block that moved to another file is found, with its lines on both sides", () => {
  assert.deepEqual(movedAs(["// totals", ...body]), [
    {
      from: { path: "a.ts", start: 12, end: 20 },
      to: { path: "b.ts", start: 1, end: 9 },
      gaps: [],
      isIndentedDifferently: false,
      linesChanged: 0,
      linesLeftOut: 0,
      isBesideRemoved: false,
    },
  ]);
});

test("a bracket at the edge belongs to the block, also when other code took its place", () => {
  const other = ["function greet(user) {", "  mailer.send(user.name);", "}"];
  const ends = (...files: Parameters<typeof movesIn>) =>
    movesIn(...files).map(({ from, to, isBesideRemoved }) => [from.start, from.end, to.start, to.end, isBesideRemoved]);
  const wrap = (lines: string[]) => ["(", ...lines, ");"];
  const replaced = [...rest, "", ...other];
  assert.deepEqual(ends(["a.ts", [...rest, "", ...body], replaced], ["b.ts", null, body]), [[13, 20, 0, 8, false]]);
  assert.deepEqual(ends(["a.ts", body, null], ["b.ts", replaced, [...rest, "", ...body]]), [[0, 8, 13, 20, false]]);
  assert.deepEqual(ends(["a.ts", wrap(body), wrap(other)], ["b.ts", null, wrap(body)]), [[1, 8, 0, 10, false]]);
});

test("a bracket that isn't at the old place too, or closes the code above, is not a part of the block", () => {
  const other = ["function greet(user) {", "  mailer.send(user.name);", "}"];
  const above = [...rest, "}", ""];
  const lines = (now: string[]) => {
    const [{ to }] = movesIn(["a.ts", [...above, ...body], [...above, ...other]], ["b.ts", null, now]);
    return now.slice(to.start, to.end);
  };
  assert.deepEqual(lines([...body, "", "}", ")"]), body);
  assert.deepEqual(lines([...body.slice(0, 7), "});"]), body.slice(0, 7));
  assert.deepEqual(lines(["greet();", "}", "", ...body]), ["", ...body]);
});

test("a block that moved within its file is found", () => {
  const [move, ...others] = movesIn(["a.ts", [...body, "", ...rest], [...rest, "", ...body]]);
  assert.equal(others.length, 0);
  assert.deepEqual([move.from.path, move.from.start, move.to.start], ["a.ts", 0, 13]);
});

test("a line that changed or got lost on the way is told, also at the edges", () => {
  const without = (...lost: number[]) => body.filter((_, index) => !lost.includes(index));
  const told = (now: string[]) => {
    const [move] = movedAs(now);
    return [move.linesChanged, move.linesLeftOut, move.gaps.flatMap(({ oldLines }) => oldLines)];
  };
  assert.deepEqual(told(body.with(3, "  const total = 0;")), [1, 0, [body[3]]]);
  assert.deepEqual(told(body.with(0, "export function readTotal(order) {")), [1, 0, [body[0]]]);
  assert.deepEqual(told(without(4)), [0, 1, [body[4]]]);
  assert.deepEqual(told(without(1)), [0, 1, [body[1]]]);
  assert.deepEqual(told(without(6)), [0, 1, [body[6]]]);
  assert.deepEqual(told([...without(6), "", "const next = 1;"]), [0, 1, [body[6]]]);
});

test("many lines that got lost or were replaced on the way are told too", () => {
  const many = Array.from({ length: 9 }, (_, index) => `  checkRule${index}(order, prices);`);
  many.splice(4, 0, "");
  const others = many.map((line, index) => line && `  applyOther(${index});`);
  const middle = [...body.slice(0, 4), ...many, ...body.slice(4)];
  const [lost, ...moreLost] = movedAs(body, middle);
  assert.deepEqual([lost.linesLeftOut, lost.gaps[0].oldLines, moreLost], [10, many, []]);
  const [replaced, ...moreReplaced] = movedAs([...body.slice(0, 4), ...others, ...body.slice(4)], middle);
  assert.deepEqual([replaced.linesChanged, moreReplaced], [10, []]);
  const [tail] = movedAs(body, [...body.slice(0, 7), ...many, "}"]);
  assert.deepEqual([tail.linesLeftOut, tail.gaps[0].oldLines], [10, many]);
});

test("a deleted function between two moved ones is not a part of them", () => {
  const second = body.map((line) => line.replace(/[a-z]{4,}/g, "$&Two"));
  const deleted = body.map((line) => line.replace(/[a-z]{4,}/g, "$&Gone"));
  const moves = movedAs([...body, "", ...second], [...body, "", ...deleted, "", ...second]);
  assert.deepEqual(moves.map(({ linesChanged, linesLeftOut }) => linesChanged + linesLeftOut), [0, 0]);
});

test("two lines that changed places are not only moved", () => {
  const swapped = body.with(4, body[5]).with(5, body[4]);
  const [move, ...others] = movedAs(swapped);
  assert.equal(others.length, 0);
  assert.ok(move.linesChanged + move.linesLeftOut > 0);
});

test("another indentation is fine for the whole block, not for one line of it", () => {
  const deeper = body.map((line) => `    ${line}`);
  const [move] = movedAs(deeper);
  assert.deepEqual([move.isIndentedDifferently, move.linesChanged], [true, 0]);
  const [uneven] = movedAs(deeper.with(4, body[4]));
  assert.deepEqual([uneven.linesChanged, uneven.gaps[0].oldLines], [1, [body[4]]]);
});

test("lines that only got another indentation in their place didn't move", () => {
  const wrapped = ["if (isOpen) {", ...body.map((line) => `  ${line}`), "}"];
  assert.deepEqual(movesIn(["a.ts", [...rest, ...body], [...rest, ...wrapped]]), []);
});

test("a copy to two places is not a move, also when one copy is a little different", () => {
  const copies = (second: string[]) =>
    movesIn(["a.ts", [...rest, ...body], rest], ["b.ts", null, body], ["c.ts", null, second]);
  assert.deepEqual(copies(body), []);
  assert.deepEqual(copies(body.with(3, "  const total = 0;")), []);
});

test("imports, braces, repeated lines and small blocks are not a move", () => {
  const imports = ["one", "two", "three", "four", "five"].map(
    (name) => `import { ${name}, ${name}Again } from "./${name}/somewhere.ts";`,
  );
  const longImport = ["import {", ...imports.map((_, index) => `  somethingUseful${index},`), '} from "./useful.ts";'];
  assert.deepEqual(movedAs(longImport, longImport), []);
  const repeated = Array.from({ length: 6 }, () => ["  expect(result).toEqual(expected);", "});", ""]).flat();
  assert.deepEqual(movedAs(imports, imports), []);
  assert.deepEqual(movedAs(repeated, repeated), []);
  assert.deepEqual(movedAs(body.slice(0, 3), body.slice(0, 3)), []);
});

test("a renamed file is not a move", () => {
  assert.deepEqual(movesIn(["new.ts", [...rest, ...body], [...rest, ...body], "old.ts"]), []);
  const changed = [...rest, ...body.with(3, "  const total = 0;")];
  assert.deepEqual(movesIn(["new.ts", [...rest, ...body], changed, "old.ts"]), []);
});
