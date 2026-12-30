/**
 * The parser doesn't read what is inside a macro.
 * So `println!(a)` is read as if it were the call `println (a)`.
 */

import type { Node, Parser, Tree } from "web-tree-sitter";
import { parentOfType } from "../syntax.ts";

type Macro = { sign: number; start: number; end: number };

/**
 * Reads the file again with macros as calls.
 * A macro that can't be read that way is left alone, so it doesn't break the code around it.
 */
export function readMacrosAsCalls(parser: Parser, text: string, tree: Tree): Tree {
  const macros = tree.rootNode.descendantsOfType("token_tree").flatMap((tokens) => (tokens && asMacro(text, tokens)) ?? []);
  if (macros.length === 0) return tree;
  const first = parseWith(parser, text, macros);
  const readable = macros.filter((macro) => isReadable(first, macro));
  if (readable.length === macros.length) return pick(first, tree);
  first.delete();
  return pick(parseWith(parser, text, readable), tree);
}

/** Finds the `!` and the brackets of a macro call. */
function asMacro(text: string, tokens: Node): Macro | undefined {
  const sign = tokens.previousSibling;
  const isCall = sign?.type === "!" && sign.previousSibling && text[tokens.startIndex] !== "{";
  if (!isCall || parentOfType(tokens, "macro_definition")) return undefined;
  return { sign: sign.startIndex, start: tokens.startIndex, end: tokens.endIndex - 1 };
}

/** Changes only single signs, so every place in the file stays the same. */
function parseWith(parser: Parser, text: string, macros: Macro[]): Tree {
  const letters = text.split("");
  for (const { sign, start, end } of macros) {
    letters[sign] = " ";
    letters[start] = "(";
    letters[end] = ")";
  }
  return parser.parse(letters.join(""))!;
}

/** Says if the inside of the macro is now normal code. */
function isReadable(tree: Tree, { start, end }: Macro): boolean {
  const values = tree.rootNode.descendantForIndex(start, end + 1);
  return values?.type === "arguments" && values.startIndex === start && !values.hasError;
}

/** Takes the new version if the file can be read, and deletes the other one. */
function pick(wanted: Tree, other: Tree): Tree {
  const isUsable = wanted.rootNode.type !== "ERROR";
  (isUsable ? other : wanted).delete();
  return isUsable ? wanted : other;
}
