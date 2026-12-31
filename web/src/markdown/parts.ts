/** Reads a Markdown file into parts that know which lines they are, and a message into the same parts. */

import MarkdownIt from "markdown-it";
import type { StateBlock, StateCore, StateInline, Token } from "markdown-it";
import { readLink } from "./links.ts";

export type Lines = { first: number; last: number };

export type Node = {
  type: string;
  tag: string;
  text: string;
  info: string;
  attributes: Record<string, string>;
  children: Node[];
  lines?: Lines;
  name?: string;
  isDone?: boolean;
};

export type Page = { nodes: Node[]; parts: Lines[]; problem?: string };

export const longestText = 512 * 1024;
const deepest = 99;
const mostTokens = 200_000;
const mostPictures = 2000;
const frontMatter = /^---[ \t]*\n(?:.*\n)*?(?:---|\.\.\.)[ \t]*(?:\n|$)/;
const holdsParts = new Set(["bullet_list", "ordered_list", "list_item", "table", "thead", "tbody"]);
const holdsBlocks = new Set(["list_item", "blockquote"]);
const hasWords = /[^\s>*+\d.)-]/;

const reader = new MarkdownIt({ html: true, linkify: true });
reader.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
reader.validateLink = (address) => readLink(address) !== undefined;

/** Stars and underscores in names, sums and patterns, like `*.ts`, `src/**`, `a*b`, `.*foo` and `__init__`. */
const plainMarks = /\*(?=\.\w)|(?<=\/)\*(?!\*)|(?<=\/)\*\*(?=\/)|(?<=\w)\*+(?=\w)|(?<=[.)\]])\*(?=[\w()[\\/?$])|__+/y;

/**
 * Many messages are plain text, with code in them that has no backticks. So this one reads less as Markdown:
 * no HTML, `\` and `&lt;` stay, spaces stay, and a line below a sentence doesn't make it a heading.
 */
const messageReader = new MarkdownIt({ linkify: true });
messageReader.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
messageReader.validateLink = (address) => readLink(address)?.to === "web";
messageReader.disable(["lheading", "escape", "entity", "newline"]);
const [readIndented] = new MarkdownIt("zero").enable("code").block.ruler.getRules("");
messageReader.block.ruler.at("code", readIndentedCode);
messageReader.inline.ruler.before("emphasis", "plain_marks", keepPlainMarks);
messageReader.core.ruler.after("block", "first_spaces", keepFirstSpaces);

/**
 * Reads the file. It gives a problem when there is too much in it to draw.
 * The settings between `---` at the top are hidden from the parser, but they keep their lines.
 */
export function readPage(source: string): Page {
  const text = withPlainLineEnds(source);
  return toPage(text, reader.parse(text.replace(frontMatter, onlyLineEnds), {}), new Map());
}

/** Reads a message. Its headings get no names, because a link on a page would find them. */
export function readMessage(source: string): Page {
  if (source.length > longestText) return nothing("This message is too long to format.");
  const text = withPlainLineEnds(source);
  return toPage(text, messageReader.parse(text, {}));
}

/** Makes the tree, unless there is too much in it. */
function toPage(text: string, tokens: Token[], names?: Map<string, number>): Page {
  if (isTooDeep(tokens)) return nothing("This file has too many levels inside each other to show it as a page.");
  if (countTokens(tokens) > mostTokens) return nothing("This file has too many parts to show it as a page.");
  if ((text.match(/!\[|<img\b/gi)?.length ?? 0) > mostPictures) {
    return nothing("This file has too many pictures to show it as a page.");
  }
  const lines = text.split("\n");
  const nodes = withLeftOutLines(toNodes(tokens), lines, { first: 1, last: lines.length });
  finish(nodes, lines, names);
  return { nodes, parts: findParts(nodes) };
}

/** The part with this line, or the last one before it. */
export function partOf(parts: Lines[], line: number): Lines | undefined {
  let [low, high] = [0, parts.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (parts[middle].first <= line) low = middle + 1;
    else high = middle;
  }
  return parts[Math.max(0, low - 1)];
}

/** Only the text, without links and other marks. */
export function textOf({ type, text, children }: Node): string {
  if (type === "softbreak" || type === "hardbreak") return " ";
  return children.length > 0 ? children.map(textOf).join("") : text;
}

/** An empty page, with the reason. */
function nothing(problem: string): Page {
  return { nodes: [], parts: [], problem };
}

/** The parser leaves out what is deeper than this, so then we show no page at all. */
function isTooDeep(tokens: Token[]): boolean {
  return tokens.some(({ level, children }) => level >= deepest || (children !== null && isTooDeep(children)));
}

/** Counts the parts, and the words and links in them. */
function countTokens(tokens: Token[]): number {
  return tokens.reduce((count, { children }) => count + 1 + (children?.length ?? 0), 0);
}

/** Turns the flat list of the parser into a tree. */
function toNodes(tokens: Token[]): Node[] {
  const top: Node[] = [];
  const open = [top];
  for (const token of tokens) {
    if (token.nesting === -1) {
      open.pop();
      continue;
    }
    const node = {
      type: token.type.replace(/_open$/, ""),
      tag: token.hidden ? "" : token.tag,
      text: token.content,
      info: token.info,
      attributes: Object.fromEntries((token.attrs ?? []).map(([name, value]) => [name, String(value)])),
      children: toNodes(token.children ?? []),
      lines: token.map ? { first: token.map[0] + 1, last: token.map[1] } : undefined,
    };
    open.at(-1)!.push(node);
    if (token.nesting === 1) open.push(node.children);
  }
  return top;
}

/** Adds what the parser doesn't tell: names of headings, tasks and lines that it left out. */
function finish(nodes: Node[], lines: string[], names?: Map<string, number>) {
  for (const node of nodes) {
    if (names && node.type === "heading") node.name = nameOf(node, names);
    if (node.type === "list_item") findTask(node);
    if (node.type === "inline") joinPictures(node);
    if (holdsBlocks.has(node.type)) node.children = withLeftOutLines(node.children, lines, node.lines!);
    finish(node.children, lines, names);
  }
}

/** The name that a link to this heading uses, made like GitHub does it. */
function nameOf(heading: Node, names: Map<string, number>): string {
  const words = textOf(heading).trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "");
  const name = words.replace(/\s/g, "-");
  const times = names.get(name) ?? 0;
  names.set(name, times + 1);
  return times > 0 ? `${name}-${times}` : name;
}

/** The parser gives every tag by itself. This puts a `<picture>` and what is in it together again. */
function joinPictures(words: Node) {
  let open: Node | undefined;
  words.children = words.children.filter((node) => {
    const isHtml = node.type === "html_inline";
    const isInside = open !== undefined && (isHtml || node.type === "softbreak" || !node.text.trim());
    if (isInside) open!.text += isHtml ? node.text : " ";
    if (!isInside || /^<\/picture/i.test(node.text)) open = undefined;
    if (!isInside && isHtml && /^<picture\b/i.test(node.text)) open = node;
    return !isInside;
  });
}

/** Turns `[x]` at the start of a list item into a checkbox. */
function findTask(item: Node) {
  const [start] = item.children;
  const words = start?.type === "paragraph" ? start.children[0]?.children[0] : undefined;
  const [box, mark] = /^\[([ xX])\]\s+/.exec(words?.text ?? "") ?? [];
  if (!box || words?.type !== "text") return;
  item.isDone = mark !== " ";
  words.text = words.text.slice(box.length);
}

/**
 * The parser says nothing about some lines, like the address of a link.
 * They are shown as text, so that a file can't hide anything from you.
 */
function withLeftOutLines(nodes: Node[], lines: string[], { first, last }: Lines): Node[] {
  const all: Node[] = [];
  let next = first;
  /** Adds the lines that were left out before this one. */
  const addUntil = (end: number) => {
    const left = trim(lines, { first: next, last: end });
    if (left.first > left.last) return;
    const text = lines.slice(left.first - 1, left.last).join("\n");
    all.push({ type: "left_out", tag: "", text, info: "", attributes: {}, children: [], lines: left });
  };
  for (const node of nodes) {
    addUntil(node.lines!.first - 1);
    all.push(node);
    next = node.lines!.last + 1;
  }
  addUntil(last);
  return all;
}

/** Takes off lines at both ends that have no words. */
function trim(lines: string[], { first, last }: Lines): Lines {
  while (first <= last && !hasWords.test(lines[first - 1])) first += 1;
  while (last >= first && !hasWords.test(lines[last - 1])) last -= 1;
  return { first, last };
}

/** The lines of every part, from top to bottom. */
function findParts(nodes: Node[]): Lines[] {
  return nodes.flatMap(({ type, lines, children }) => (holdsParts.has(type) ? findParts(children) : (lines ?? [])));
}

/** Every line ends with only a line feed. */
function withPlainLineEnds(text: string): string {
  return text.replace(/^\ufeff/, "").replace(/\r\n/g, "\n").replace(/\r/g, " ");
}

/**
 * Four spaces make a block of code, but only between blank lines and below a line that isn't indented too.
 * Otherwise it is the middle of code without backticks, and that has to stay together.
 */
function readIndentedCode(state: StateBlock, start: number, end: number, silent: boolean): boolean {
  const isIndented = (line: number) => state.sCount[line] - state.blkIndent >= 4;
  let above = start - 1;
  while (above >= 0 && state.isEmpty(above)) above -= 1;
  if (!isIndented(start) || (above >= 0 && isIndented(above))) return false;
  let below = start;
  while (below < end && (state.isEmpty(below) || isIndented(below))) below += 1;
  return (below === end || state.isEmpty(below - 1)) && readIndented(state, start, end, silent);
}

/** Leaves these marks as text, before the parser makes bold or italic of them. */
function keepPlainMarks(state: StateInline, silent: boolean): boolean {
  plainMarks.lastIndex = state.pos;
  const [marks] = plainMarks.exec(state.src) ?? [];
  if (!marks) return false;
  if (!silent) state.pending += marks;
  state.pos += marks.length;
  return true;
}

/** Puts back the spaces that the parser takes off the first line of a paragraph. */
function keepFirstSpaces({ src, tokens }: StateCore) {
  const lines = src.split("\n");
  tokens.forEach(({ type, level, map }, index) => {
    if (type !== "paragraph_open" || level > 0) return;
    const words = tokens[index + 1];
    words.content = /^[ \t]*/.exec(lines[map![0]])![0] + words.content;
  });
}

/** Takes the text away and keeps the lines. */
function onlyLineEnds(text: string): string {
  return text.replace(/[^\n]/g, "");
}
