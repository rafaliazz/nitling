/** Loads the parsers. They are WebAssembly files. */

import { Language, Parser } from "web-tree-sitter";
import type { Grammar } from "./grammars.ts";

type Wasm = { engine: string; grammars: Record<Grammar, string | Uint8Array> };

/** Loads the parser of a language when it is needed for the first time. */
export function loadGrammars({ engine, grammars }: Wasm) {
  const parsers = new Map<Grammar, Promise<Parser>>();
  let started: Promise<void> | undefined;

  /** Starts the engine first, only once for all languages. */
  async function load(grammar: Grammar): Promise<Parser> {
    started ??= Parser.init({ locateFile: () => engine });
    await started;
    const parser = new Parser();
    parser.setLanguage(await Language.load(grammars[grammar]));
    return parser;
  }

  return (grammar: Grammar): Promise<Parser> => {
    if (!parsers.has(grammar)) parsers.set(grammar, load(grammar));
    return parsers.get(grammar)!;
  };
}
