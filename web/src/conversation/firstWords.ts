/** The line that stands for a folded message. */

import { readMessage } from "../markdown/parts.ts";
import type { Node } from "../markdown/parts.ts";

/** The first line with words, without the marks of Markdown. A block of code only counts when there is nothing else. */
export function firstWords(text: string): string {
  const lines = linesIn(readMessage(text).nodes);
  const isCode = ({ type }: Node) => type === "fence" || type === "code_block";
  const inOrder = [...lines.filter((line) => !isCode(line)), ...lines.filter(isCode)].map(wordsIn);
  return [...inOrder, text].join("\n").split("\n").find((line) => line.trim())?.trim() ?? "";
}

/** The parts that are a line of their own, like a paragraph or a row of a table. */
function linesIn(nodes: Node[]): Node[] {
  const isLine = ({ type, children }: Node) => type === "inline" || type === "tr" || children.length === 0;
  return nodes.flatMap((node) => (isLine(node) ? [node] : linesIn(node.children)));
}

/** The words, with inline code between backticks. */
function wordsIn({ type, text, children }: Node): string {
  if (type === "code_inline") return `\`${text}\``;
  return children.length > 0 ? children.map(wordsIn).join(type === "tr" ? " " : "") : text;
}
