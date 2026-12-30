/** Which language a file has, by the end of its name. */

export type Grammar = "python" | "javascript" | "typescript" | "tsx" | "rust";

const grammarOf: Record<string, Grammar> = {
  py: "python",
  pyi: "python",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  rs: "rust",
};

/** The language of a file, or nothing when we don't know it. */
export function findGrammar(path: string): Grammar | undefined {
  const ending = path.slice(path.lastIndexOf(".") + 1);
  return Object.hasOwn(grammarOf, ending) ? grammarOf[ending] : undefined;
}

/** The file endings of these languages, for the search on the server. */
export function endingsOf(grammars: Set<Grammar | undefined>): string[] {
  return Object.keys(grammarOf).filter((ending) => grammars.has(grammarOf[ending]));
}
