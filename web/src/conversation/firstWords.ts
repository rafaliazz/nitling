/** The line that stands for a folded message. */

export const fencedCode = /^(`{3,})[^`\n]*\n([\s\S]*?)\n?^\1`*[ \t]*(?:\n|$)/m;

/** The first line with words. Code only counts when there is nothing else. */
export function firstWords(text: string): string {
  const parts = text.replaceAll("\r\n", "\n").split(fencedCode);
  const words = parts.filter((_, index) => index % 3 === 0);
  const code = parts.filter((_, index) => index % 3 === 2);
  const lines = [...words, ...code].join("\n").split("\n");
  return lines.find((line) => line.trim())?.trim() ?? "";
}
