import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDiffFromFile } from "@pierre/diffs";
import type { ChangedFile } from "../shared/api.ts";
import { hasManyChanges, whyFolded } from "./noise.ts";
import { countLines, parseFile } from "./parsedFiles.ts";

const file = (oldText: string, newText: string) => ({ path: "a.ts", oldPath: null, oldText, newText }) as ChangedFile;
const code = (count: number, end = "\n") =>
  Array.from({ length: count }, (_, index) => `const value${index} = ${index};${end}`).join("");

test("the fast way to compare finds the same lines as the usual one", () => {
  const pairs = [
    ["one\ntwo\n", "one\r\ntwo\r\n"],
    ["a\n}\n\nb\n}\n", "a\n}\n\nnew\n}\n\nb\n}"],
    ["same\n--- a\n+++ b\n@@ -1 +1 @@\n", "same\n-- a\n++ b\n@@ -1 +1 @@\n\u2028é\ud83d\ude00\ud800\n"],
    [code(60), code(60).replace("value7 ", "seven ").replace("value40 ", "forty ")],
  ];
  for (const [oldText, newText] of pairs) {
    const usual = parseDiffFromFile({ name: "a.ts", contents: oldText }, { name: "a.ts", contents: newText });
    assert.deepEqual(parseFile(file(oldText, newText)), usual);
  }
});

test("a file with other line endings on every line is compared quickly", () => {
  const start = performance.now();
  assert.deepEqual(countLines(file(code(5000), code(5000, "\r\n"))), { added: 5000, removed: 5000 });
  assert.ok(performance.now() - start < 2000);
});

test("only a file with very many changed lines starts folded, not a long file with a small change", () => {
  assert.equal(whyFolded(file(code(5001), code(5001, "\r\n"))), "More than 10,000 changed lines");
  assert.equal(hasManyChanges(file("", code(10_001))), true);
  assert.equal(hasManyChanges(file(code(20_000), `${code(20_000)}one more\n`)), false);
});
