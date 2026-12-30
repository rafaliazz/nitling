/** What every language has to offer. A new language goes here, in `grammars.ts` and in `wasm.ts`. */

import type { Node } from "web-tree-sitter";
import type { Grammar } from "./grammars.ts";
import type { Project, SourceFile } from "./project.ts";
import type { Binding, Kind, Target } from "./syntax.ts";
import { python } from "./python/index.ts";
import { rust } from "./rust/index.ts";
import { typescript } from "./typescript/index.ts";

export type Language = {
  isName: (node: Node) => boolean;
  bindingOf: (node: Node) => Binding | undefined;
  resolve: (project: Project, file: SourceFile, node: Node) => Promise<Target[]>;
  wantedKinds: (node: Node) => Kind[];
};

const languages: Record<Grammar, Language> = {
  python,
  rust,
  javascript: typescript,
  typescript,
  tsx: typescript,
};

/** The rules for this file. */
export function languageFor(file: SourceFile): Language {
  return languages[file.grammar];
}
