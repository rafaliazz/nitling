import assert from "node:assert/strict";
import { test } from "node:test";
import { isOnlyPictures } from "./html.ts";
import { readLink } from "./links.ts";
import { partOf, readMessage, readPage, textOf } from "./parts.ts";
import type { Node } from "./parts.ts";

const numbers = (text: string) => readPage(text).parts.map(({ first, last }) => [first, last]);
const all = (nodes: Node[]): Node[] => nodes.flatMap((node) => [node, ...all(node.children)]);
const ofType = (text: string, type: string) => all(readPage(text).nodes).filter((node) => node.type === type);

test("every part knows its lines, also in lists, tables and after front matter", () => {
  const list = "- a\n  more\n  - b\n\n    c\n- d\n";
  assert.deepEqual(numbers(list), [[1, 2], [3, 3], [5, 5], [6, 6]]);
  assert.deepEqual(numbers("|a|b|\n|-|-|\n|1|2|\n|3|4|\n"), [[1, 1], [3, 3], [4, 4]]);
  assert.deepEqual(numbers("---\ntitle: a\n---\n\n# b\n\n```js\nc\n```\n"), [[2, 2], [5, 5], [7, 9]]);
  assert.deepEqual(numbers("\ufeff---\ntitle: a\n---\n\n# b\n"), [[2, 2], [5, 5]]);
  assert.deepEqual(numbers("a\r\n\r\nb\rc\r\n\r\nd\r\n"), [[1, 1], [3, 3], [5, 5]]);
});

test("a line between two parts belongs to the one above it", () => {
  const { parts } = readPage("# a\n\nb\n\n\nc\n");
  assert.deepEqual([1, 2, 3, 5, 6, 99].map((line) => partOf(parts, line)?.first), [1, 1, 3, 3, 6, 6]);
});

test("lines that Markdown leaves out are still shown", () => {
  const leftOut = (text: string) => ofType(text, "left_out").map(({ text, lines }) => [lines?.first, text]);
  assert.deepEqual(leftOut("a\n\n[note]: /a (secret)\n\nb\n"), [[3, "[note]: /a (secret)"]]);
  assert.deepEqual(leftOut("> a\n>\n> [note]: /a (secret)\n"), [[3, "> [note]: /a (secret)"]]);
});

test("a file that is nested too deep or has too many parts is not a page", () => {
  const list = Array.from({ length: 200 }, (_, depth) => `${"  ".repeat(depth)}- a`).join("\n");
  for (const text of [">".repeat(100_000), `${"*".repeat(50_000)}a${"*".repeat(50_000)}`, list]) {
    assert.match(readPage(text).problem ?? "", /levels/);
  }
  assert.match(readPage("- a\n".repeat(100_000)).problem ?? "", /parts/);
  assert.match(readPage(`<img src="a.png">`.repeat(3000)).problem ?? "", /pictures/);
});

test("tasks and headings", () => {
  const items = ofType("- [ ] a\n- [x] b\n- [c] d\n", "list_item");
  assert.deepEqual(items.map((item) => [item.isDone, textOf(item)]), [[false, "a"], [true, "b"], [undefined, "[c] d"]]);
  const headings = ofType("# What's `new`?\n\n# A b\n\n# A b\n", "heading");
  assert.deepEqual(headings.map(({ name }) => name), ["whats-new", "a-b", "a-b-1"]);
});

test("only web, mail, files of the repo and headings are links", () => {
  assert.deepEqual(readLink("https://example.com/a"), { to: "web", address: "https://example.com/a" });
  assert.deepEqual(readLink("//example.com"), { to: "web", address: "https://example.com/" });
  assert.deepEqual(readLink("mailto:a@example.com"), { to: "web", address: "mailto:a@example.com" });
  assert.deepEqual(readLink("../a%20b.ts#L7", "docs/new/x.md"), { to: "file", path: "docs/a b.ts", line: 7 });
  assert.deepEqual(readLink("../%C3%BC%20%23%2520.png?raw=true", "docs/x.md"), { to: "file", path: "ü #%20.png", line: 0 });
  assert.deepEqual(readLink("../../../../a.png", "docs/x.md"), { to: "file", path: "a.png", line: 0 });
  assert.deepEqual(readLink("/a.md#b", "docs/x.md"), { to: "file", path: "a.md", line: 0 });
  assert.deepEqual(readLink("#Get-it"), { to: "heading", name: "get-it" });
  for (const address of ["javascript:alert(1)", " JaVa\nScript:alert(1)", "data:text/html,a", "file:///c:/a", "vbscript:a", "ftp://a.b", "#", "%zz"]) {
    assert.equal(readLink(address), undefined, address);
  }
  const words = "[a](javascript:b) [c](data:text/html,d) [e](ftp://a.b) README.md main.rs";
  assert.deepEqual(ofType(words, "link"), []);
  assert.equal(textOf(readPage(words).nodes[0]), words);
});

test("plain text and code without backticks stay as they are in a message", () => {
  const texts = [
    "src/*.ts and src/**/*.ts, *.js and dist/*",
    "a*b*c, x**2 + y**2, f(*args, **kwargs)",
    String.raw`.*foo.* ^(.*)/(.*)$ /.*\.ts/ [a-z]*b[0-9]* (a)*(b)*`,
    "\u3000\u4f60\u597d",
    "__init__.py, snake_case_names, #123",
    String.raw`C:\repo\.git and \d+\.\d+, a &lt; b, List<string>, <div>`,
    "function a() {\n  const b = 1;\n\n  return b;\n}",
    "    one\n  two   three\n===",
    "class A:\n    b = 1\n\n    def c(self):\n        return 2",
    "if (a) {\n\n    b();\n}",
    "[x]: y",
    "handlers[name](event), [a](src/a.ts#L2), [b](#c), [d](javascript:e), ![f](g.png)",
  ];
  for (const text of texts) assert.equal(readMessage(text).nodes.map(textOf).join("\n\n"), text);
});

test("a block between blank lines with four spaces is code in a message", () => {
  const codeIn = (text: string) => all(readMessage(text).nodes).filter(({ type }) => type === "code_block").map(({ text }) => text);
  assert.deepEqual(codeIn("Example:\n\n    a(1);  // b\n\n      c(22);\n\nMore"), ["a(1);  // b\n\n  c(22);\n"]);
  assert.deepEqual(codeIn("1. Run:\n\n       npm test"), ["npm test\n"]);
});

test("a message has the marks that people mean", () => {
  const types = (text: string) => all(readMessage(text).nodes).map(({ type }) => type);
  for (const text of ["**src/*.ts**", "**.env** is", "**/api/users** is", "**a_b**", "**Done.** a", "**a()**"]) assert.ok(types(text).includes("strong"), text);
  assert.deepEqual(types("a\n---\nb").filter((type) => type === "heading" || type === "hr"), ["hr"]);
  assert.deepEqual(readMessage("# a").nodes.map(({ type, name }) => [type, name]), [["heading", undefined]]);
  assert.match(readMessage("a\n".repeat(300_000)).problem ?? "", /too long/);
});

test("HTML is left out only when it says nothing more than its pictures", () => {
  const picture = `<picture>\n <source media="(prefers-color-scheme: dark)" srcset="b.png">\n <img src='a.png' alt="a > b" width=20>\n</picture>`;
  for (const html of [picture, `<p align="center">\n${picture}<br>\n</p>`]) assert.ok(isOnlyPictures(html), html);
  const others = [`${picture} words`, `<!-- words -->${picture}`, `<p title="words">${picture}</p>`, `<img src="a.png" onerror="b()">`, `<a href="/b">${picture}</a>`];
  for (const html of others) assert.ok(!isOnlyPictures(html), html);
});

test("the tags of a picture between words stay together, and the words stay", () => {
  const html = (text: string) => ofType(text, "html_inline").map(({ text }) => text);
  const picture = `<picture><source srcset="b.png"> <img src="a.png"></picture>`;
  assert.deepEqual(html(`a ${picture} b <img src="c.png">`), [picture, `<img src="c.png">`]);
  assert.equal(textOf(readPage("a <picture> b <img> c").nodes[0]), "a <picture> b <img> c");
});
