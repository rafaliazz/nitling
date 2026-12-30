import assert from "node:assert/strict";
import { test } from "node:test";
import { firstWords } from "./firstWords.ts";

test("a folded answer shows its first words, not the fence of a code block", () => {
  assert.equal(firstWords("```js\nconst a = 1;\n```\n\nIt prints nothing.\nReally."), "It prints nothing.");
  assert.equal(firstWords("\r\n Done.\r\nMore"), "Done.");
  assert.equal(firstWords("```js\nconst a = 1;\n```"), "const a = 1;");
  assert.equal(firstWords(" \n"), "");
});
