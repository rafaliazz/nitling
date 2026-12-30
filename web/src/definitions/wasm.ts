/** The addresses of the parser files, as Vite puts them in the page. */

import engine from "web-tree-sitter/web-tree-sitter.wasm?url";
import javascript from "tree-sitter-javascript/tree-sitter-javascript.wasm?url";
import python from "tree-sitter-python/tree-sitter-python.wasm?url";
import rust from "tree-sitter-rust/tree-sitter-rust.wasm?url";
import tsx from "tree-sitter-typescript/tree-sitter-tsx.wasm?url";
import typescript from "tree-sitter-typescript/tree-sitter-typescript.wasm?url";

export const wasm = { engine, grammars: { javascript, python, rust, tsx, typescript } };
