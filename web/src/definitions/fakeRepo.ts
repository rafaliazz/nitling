import { readFileSync } from "node:fs";
import { findDefinition } from "./find.ts";
import { loadGrammars } from "./parsers.ts";
import { openProject } from "./project.ts";

const packages = new URL("../../node_modules/", import.meta.url);
const readWasm = (path: string) => readFileSync(new URL(path, packages));

const parserFor = loadGrammars({
  engine: new URL("web-tree-sitter/web-tree-sitter.wasm", packages).pathname.replace(/^\/(\w:)/, "$1").replaceAll("%20", " "),
  grammars: {
    javascript: readWasm("tree-sitter-javascript/tree-sitter-javascript.wasm"),
    python: readWasm("tree-sitter-python/tree-sitter-python.wasm"),
    rust: readWasm("tree-sitter-rust/tree-sitter-rust.wasm"),
    tsx: readWasm("tree-sitter-typescript/tree-sitter-tsx.wasm"),
    typescript: readWasm("tree-sitter-typescript/tree-sitter-typescript.wasm"),
  },
});

export function goFrom(files: Record<string, string>, leftOut: string[] = []) {
  const project = openProject(
    {
      files: async () => Object.keys(files),
      read: async (paths) => paths.map((path) => (leftOut.includes(path) ? null : files[path])),
      findWord: async (word) => Object.keys(files).filter((path) => new RegExp(`\\b${word}\\b`).test(files[path])),
    },
    parserFor,
  );

  return async (path: string, before: string): Promise<string> => {
    const at = files[path].indexOf(before) + before.length;
    const above = files[path].slice(0, at).split("\n");
    const answer = await findDefinition(project, path, above.length, above.at(-1)!.length);
    if (answer.found === "one") return `${answer.place.path}:${answer.place.line}`;
    if (answer.found === "outside") return `outside ${answer.from}`;
    if (answer.found === "nothing") return "nothing";
    return `${answer.found} ${answer.places.map(({ path, line }) => `${path}:${line}`).join(" ")}`;
  };
}
