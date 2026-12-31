/** The line that stands for a folded message. */

import { readMessage } from "../markdown/parts.ts";
import type { Node } from "../markdown/parts.ts";

/**
 * The first line that says something, without the marks of Markdown.
 * A title or a row of a table only counts when there is no other text, and a block of code after that.
 */
export function firstWords(text: string): string {
  const [lines, titles, code]: string[][] = [[], [], []];
  for (const node of linesIn(readMessage(text).nodes)) {
    const words = wordsIn(node);
    if (node.type === "fence" || node.type === "code_block") code.push(words);
    else if (node.type === "heading" || node.type === "tr") titles.push(words);
    else if (startsWithTitle(node)) {
      const [title, ...more] = words.split("\n");
      titles.push(title);
      lines.push(more.join("\n"));
    } else lines.push(words);
  }
  return [...lines, ...titles, ...code, text].join("\n").split("\n").find((line) => line.trim())?.trim() ?? "";
}

/** Says if the first line is only bold. */
function startsWithTitle({ children }: Node): boolean {
  const [first, next] = children.filter(({ type, text }) => type !== "text" || text);
  return first?.type === "strong" && (!next || /^:?\s*\n/.test(next.text));
}

/** The parts that are a line of their own, like a paragraph or a row of a table. */
function linesIn(nodes: Node[]): Node[] {
  const isLine = ({ type, children }: Node) => /^(inline|heading|tr)$/.test(type) || children.length === 0;
  return nodes.flatMap((node) => (isLine(node) ? [node] : linesIn(node.children)));
}

/** The words, with inline code between backticks. */
function wordsIn({ type, text, children }: Node): string {
  if (type === "code_inline") return `\`${text}\``;
  return children.length > 0 ? children.map(wordsIn).join(type === "tr" ? " " : "") : text;
}
