/** The files of the repo at one commit. They are read and parsed when they are needed. */

import type { Node, Parser, Tree } from "web-tree-sitter";
import { endingsOf, findGrammar } from "./grammars.ts";
import type { Grammar } from "./grammars.ts";
import { readMacrosAsCalls } from "./rust/macros.ts";

export type Reader = {
  files: () => Promise<string[]>;
  read: (paths: string[]) => Promise<(string | null)[]>;
  findWord: (word: string, endings: string[]) => Promise<string[]>;
};

export type SourceFile = {
  path: string;
  grammar: Grammar;
  text: string;
  tree: Tree;
  root: Node;
  names: Map<string, Node[]>;
};

export type Project = ReturnType<typeof openProject>;

const largestFile = 512 * 1024;
const mostParsed = 400;
const mostReadAhead = 150;
const settingsFile = /(^|\/)(package\.json|tsconfig\.json|Cargo\.toml)$/;

/** Remembers texts, parsed files and answers. The commit never changes, so they stay right. */
export function openProject(reader: Reader, parserFor: (grammar: Grammar) => Promise<Parser>) {
  const texts = new Map<string, Promise<string | null>>();
  const parsed = new Map<string, SourceFile>();
  const words = new Map<string, Promise<string[]>>();
  const answers = new Map<string, unknown>();
  let listed: Promise<Set<string>> | undefined;

  /** The paths of all files. */
  function files(): Promise<Set<string>> {
    listed ??= reader.files().then((paths) => new Set(paths));
    return listed;
  }

  /** Reads many files in one request, because asking for each one is slow. */
  async function readTexts(paths: string[]): Promise<void> {
    const known = await files();
    const missing = paths.filter((path) => known.has(path) && !texts.has(path));
    if (missing.length > 0) {
      const answer = reader.read(missing);
      missing.forEach((path, index) => texts.set(path, answer.then((found) => found[index] ?? null)));
    }
    await Promise.all(paths.map((path) => texts.get(path)));
  }

  /** Reads one file. */
  async function readText(path: string): Promise<string | null> {
    await readTexts([path]);
    return (await texts.get(path)) ?? null;
  }

  /** The files with this word, in the same language only. */
  function findWord(word: string, near: string): Promise<string[]> {
    if (!word) return Promise.resolve([]);
    const languages = languageOf(near);
    const key = `${[...languages]} ${word}`;
    if (!words.has(key)) words.set(key, findWordNow(word, languages));
    return words.get(key)!;
  }

  /** Searches by itself when all files are here, or else asks the server. */
  async function findWordNow(word: string, languages: Set<Grammar | undefined>): Promise<string[]> {
    const paths = [...(await files())].filter((path) => languages.has(findGrammar(path)));
    if (!paths.every((path) => texts.has(path))) return reader.findWord(word, endingsOf(languages));
    const contents = await Promise.all(paths.map((path) => texts.get(path)));
    if (contents.includes(null)) return reader.findWord(word, endingsOf(languages));
    return paths.filter((_, index) => findWordIn(contents[index] ?? "", word).length > 0);
  }

  /**
   * Parses a file, or gives the one from before.
   * Files that are too large or that can't be read are left out.
   */
  async function open(path: string): Promise<SourceFile | undefined> {
    const known = parsed.get(path);
    if (known) {
      parsed.delete(path);
      parsed.set(path, known);
      return known;
    }
    const grammar = findGrammar(path);
    const text = grammar && (await readText(path));
    if (!grammar || !text || text.length > largestFile) return undefined;
    const parser = await parserFor(grammar);
    const opened = parsed.get(path);
    if (opened) return opened;
    const parsedOnce = parser.parse(grammar === "python" ? withoutComments(text) : text)!;
    const tree = grammar === "rust" ? readMacrosAsCalls(parser, text, parsedOnce) : parsedOnce;
    if (tree.rootNode.type === "ERROR") {
      tree.delete();
      return undefined;
    }
    const file = { path, grammar, text, tree, root: tree.rootNode, names: new Map() };
    parsed.set(path, file);
    return file;
  }

  /** Reads the closest files and the settings first, so the first answer comes quickly. */
  async function readAhead(path: string): Promise<void> {
    if (texts.size > 0) return;
    const languages = languageOf(path);
    const all = [...(await files())];
    const others = all.filter((other) => languages.has(findGrammar(other)));
    const settings = all.filter((other) => settingsFile.test(other));
    const closest = [...closestFirst(settings, path).slice(0, 50), ...closestFirst(others, path).slice(0, mostReadAhead)];
    await readTexts([path, ...closest]);
  }

  return {
    files,
    readTexts,
    readText,
    readAhead,
    open,
    findWord,
    answers,
    /** Forgets the files that were used longest ago. A parsed file must be deleted by hand. */
    tidyUp() {
      answers.clear();
      for (const [path, file] of parsed) {
        if (parsed.size <= mostParsed) return;
        file.tree.delete();
        parsed.delete(path);
      }
    },
    /** Deletes all parsed files. The browser doesn't free this memory by itself. */
    close() {
      for (const file of parsed.values()) file.tree.delete();
      parsed.clear();
    },
  };
}

/**
 * Makes comment lines in Python blank, because the parser is very slow with many of them.
 * Every place in the file stays the same.
 */
function withoutComments(python: string): string {
  return python.replace(/(?<!\\\r?\n)^[ \t]*#(?![^\n]*("""|'''|\{))[^\n]*/gm, (line) => " ".repeat(line.length));
}

const webLanguages = new Set<Grammar | undefined>(["javascript", "typescript", "tsx"]);

/** The languages that can use each other's names, like TypeScript and JavaScript. */
export function languageOf(path: string): Set<Grammar | undefined> {
  const grammar = findGrammar(path);
  return webLanguages.has(grammar) ? webLanguages : new Set([grammar]);
}

/** Sorts files by how close their folder is. */
export function closestFirst(paths: string[], to: string): string[] {
  const distances = new Map(paths.map((path) => [path, folderDistance(path, to)]));
  return [...paths].sort((a, b) => distances.get(a)! - distances.get(b)! || (a < b ? -1 : 1));
}

/** How many folders you go up and down from one file to the other. */
export function folderDistance(path: string, other: string): number {
  const folders = path.split("/").slice(0, -1);
  const otherFolders = other.split("/").slice(0, -1);
  let shared = 0;
  while (shared < folders.length && folders[shared] === otherFolders[shared]) shared += 1;
  return folders.length + otherFolders.length - 2 * shared;
}

/** Every place in the file where this is a name by itself, so not a word in a comment. */
export function findNames(file: SourceFile, name: string): Node[] {
  const known = file.names.get(name);
  if (known) return known;
  const found: Node[] = [];
  for (const at of findWordIn(file.text, name)) {
    const node = file.root.descendantForIndex(at, at + name.length);
    if (node?.startIndex === at && node.endIndex === at + name.length && node.childCount === 0) found.push(node);
  }
  file.names.set(name, found);
  return found;
}

/** Where the whole word is in the text. */
function findWordIn(text: string, word: string): number[] {
  if (!word) return [];
  const found: number[] = [];
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + word.length)) {
    if (!isPartOfName(text[at - 1]) && !isPartOfName(text[at + word.length])) found.push(at);
  }
  return found;
}

/** Says if a letter next to the word makes it another word. */
function isPartOfName(character: string | undefined): boolean {
  return character !== undefined && /[\p{L}\p{N}_$]/u.test(character);
}
