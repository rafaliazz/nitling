import assert from "node:assert/strict";
import { test } from "node:test";
import { firstWords } from "./firstWords.ts";

test("a folded answer shows its first words, not the fence of a code block", () => {
  assert.equal(firstWords("```js\nconst a = 1;\n```\n\nIt prints nothing.\nReally."), "It prints nothing.");
  assert.equal(firstWords("\r\n Done.\r\nMore"), "Done.");
  assert.equal(firstWords("```js\nconst a = 1;\n```"), "const a = 1;");
  assert.equal(firstWords("    a()\n\nDone."), "Done.");
  assert.equal(firstWords(" \n"), "");
});

test("a folded answer skips a title when there is more text", () => {
  assert.equal(firstWords("**Handled**\n\n| In | Out |\n|---|---|\n| 1 | 2 |\n\nBoth work."), "Both work.");
  assert.equal(firstWords("## Result\n**Done:**\nIt works."), "It works.");
  assert.equal(firstWords("**Done**, and it works.\nMore"), "Done, and it works.");
  assert.equal(firstWords("**Handled**\n\n```js\na()\n```"), "Handled");
});

test("a folded answer has no marks of Markdown, only code keeps its backticks", () => {
  assert.equal(firstWords("## **Done**, see `a*b` and [this](https://a.b)"), "Done, see `a*b` and this");
  assert.equal(firstWords("1. *One*\n2. two"), "One");
  assert.equal(firstWords("| a | **b** |\n|---|---|\n| 1 | 2 |"), "a b");
  assert.equal(firstWords("---"), "---");
  assert.equal(firstWords(`${">".repeat(1000)} deep\nmore`), `${">".repeat(1000)} deep`);
});
