import assert from "node:assert/strict";
import { test } from "node:test";
import { goFrom } from "./fakeRepo.ts";

async function goQuickly(files: Record<string, string>, path: string, before: string): Promise<string> {
  const start = performance.now();
  const answer = await goFrom(files)(path, before);
  assert.ok(performance.now() - start < 2000, "this took too long");
  return answer;
}

test("half-written code has names without letters, and they don't stop the search", async () => {
  const files = { "a.ts": "type A = ;\nfunction f(a: A) { a.foo(); }\n" };
  assert.equal(await goQuickly(files, "a.ts", "{ a."), "outside JavaScript");
});

test("types that are made of each other end the search", async () => {
  const circle = "type A = B;\ntype B = A;\nfunction f(a: A) { a.foo(); }\n";
  assert.match(await goQuickly({ "a.ts": circle }, "a.ts", "{ a."), /^(outside|nothing)/);
});

test("thousands of comment lines after a Python function are quick, and names in f-strings stay", async () => {
  const text = `def f():\n    return 1\n${"# about it\n".repeat(4000)}print(f"""\n# {f}\n""")\n`;
  assert.equal(await goQuickly({ "a.py": text }, "a.py", "# {"), "a.py:1");
});

test("a Python line that looks like a comment but ends a string stays", async () => {
  const inString = 'x = "a \\\n# b"\ndef f():\n    return 1\nf()\n';
  assert.equal(await goQuickly({ "a.py": inString }, "a.py", "return 1\n"), "a.py:3");
  const withSeparator = "def f():\n    return 1\n# c\u2028class f:\nf()\n";
  assert.equal(await goQuickly({ "a.py": withSeparator }, "a.py", "class f:\n"), "a.py:1");
});

test("strange values in settings are skipped", async () => {
  const files = { "a.ts": "import { q } from 'm';\nq();\n", "lib/m.ts": "export const q = 1;\n", "package.json": "[5]" };
  for (const options of ['{ "paths": { "*": 5 } }', '{ "paths": 5, "baseUrl": 5 }', '{ "paths": { "*": [null, 5] } }', "null"]) {
    const strange = { ...files, "tsconfig.json": `{ "compilerOptions": ${options} }` };
    assert.equal(await goQuickly(strange, "a.ts", ";\n"), "outside m");
  }
  const mixed = { ...files, "tsconfig.json": '{ "compilerOptions": { "paths": { "*": [5, "lib/*"] } } }' };
  assert.equal(await goQuickly(mixed, "a.ts", ";\n"), "lib/m.ts:1");
});

test("settings with endless comments or empty lines are quick", async () => {
  const code = "import { q } from 'm';\nq();\n";
  assert.equal(await goQuickly({ "tsconfig.json": "/* ".repeat(80000), "a.ts": code }, "a.ts", ";\n"), "outside m");
  const crate = { "Cargo.toml": `${"\n".repeat(200000)}[dependencies]\nserde = "1"\n`, "src/main.rs": "fn main() { serde::x(); }\n" };
  assert.equal(await goQuickly(crate, "src/main.rs", "{ "), "outside serde");
});
