import assert from "node:assert/strict";
import { test } from "node:test";
import type { BranchDiff, ChangedFile } from "../shared/api.ts";
import { allLines, quoteBetween } from "./lines.ts";
import { describeCounts, describeMoves } from "./movedNotes.ts";
import { noiseLast, whyFolded } from "./noise.ts";
import { countLines, hideWhitespace, parseFile } from "./parsedFiles.ts";

const file = (oldText: string, newText: string, path = "a.py") =>
  ({ path, oldPath: null, oldText, newText }) as ChangedFile;
const hide = (...files: ChangedFile[]) => hideWhitespace({ files } as BranchDiff).files;

test("only spaces, tabs and line ends are hidden, and the lines keep their own text", () => {
  const oldText = "if a:\nb = 1\nc\nlast\nno break\n";
  const newText = "if a:\n    b=1\nc\t\r\n\nlast!\nno\u00a0break\n";
  const [shown] = hide(file(oldText, newText));
  const lines = allLines(parseFile(shown)!);
  assert.deepEqual(lines.filter(({ old }) => old === null).map(({ text }) => text), ["", "last!", "no\u00a0break"]);
  assert.deepEqual(lines[1], { old: 2, new: 2, text: "    b=1" });
  assert.deepEqual(parseFile(shown)!.deletionLines[1], "b = 1\n");
  assert.deepEqual(countLines(shown), { added: 3, removed: 2 });
});

test("a comment is about the same lines when whitespace is hidden", () => {
  const all = file("one\ntwo\nthree\nfour\n", "one\n  two\n  three!\nfour\n");
  const quote = (file: ChangedFile, line: number) => quoteBetween(parseFile(file)!, { start: line, end: line })!.lines;
  for (const line of [1, 2, 3, 4]) assert.deepEqual(quote(hide(all)[0], line), quote(all, line));
});

test("the last bracket of moved code counts as moved when whitespace is hidden", () => {
  const body = "  pay(order) {\n    const user = findUser(order);\n    checkRights(user, order);\n    save(user, addUp(order));\n  }\n";
  const files = hide(file(`stays\n${body}`, "stays\ngreet() {\n  hello();\n}\n"), file("", body, "b.py"));
  const moves = describeMoves(files.map((file) => ({ path: file.path, diff: parseFile(file)! })));
  assert.equal(describeCounts(countLines(files[0]), moves.get("a.py")!), "0 removed, 4 moved away");
  assert.equal(describeCounts(countLines(files[1]), moves.get("b.py")!), "0 new, 5 moved here");
});

test("a file with only whitespace changes folds in its own place, and has all its lines when you open it", () => {
  const spaces = file("one\ntwo\n", "one\n  two\n", "a.txt");
  const all = [spaces, file("one\n", "two\n", "b.txt"), file("a", "b", "x.lock")];
  const files = hide(...all);
  assert.equal(whyFolded(files[0]), "Only whitespace changed");
  assert.deepEqual(noiseLast(files), files);
  assert.equal(parseFile(files[0]), parseFile(spaces));
  assert.deepEqual(files.slice(1), all.slice(1));
  assert.ok(files[1] === all[1], "Nothing to hide, so it isn't drawn again");
});

test("a big file stays at the end when only its whitespace changed", () => {
  const big = file("x\n".repeat(6000), "x\r\n".repeat(6000), "a.txt");
  const paths = (files: ChangedFile[]) => noiseLast(files).map(({ path }) => path);
  const all = [big, file("one\n", "two\n", "b.txt")];
  assert.deepEqual(paths(all), ["b.txt", "a.txt"]);
  assert.deepEqual(paths(hide(...all)), ["b.txt", "a.txt"]);
});
