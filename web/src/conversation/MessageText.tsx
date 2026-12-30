/** The text of a message, with code in it. */

import { fencedCode } from "./firstWords.ts";

/** Only knows code between backticks. Everything else is plain text and never HTML. */
export function MessageText({ text }: { text: string }) {
  const parts = text.replaceAll("\r\n", "\n").split(fencedCode);
  return (
    <div className="message-text">
      {parts.map((part, index) => {
        if (index % 3 === 1 || !part) return null;
        if (index % 3 === 2) return <pre key={index}>{part}</pre>;
        return <p key={index}>{withInlineCode(part.replace(/\n$/, ""))}</p>;
      })}
    </div>
  );
}

/** Shows the parts between single backticks as code. */
export function withInlineCode(text: string) {
  return text
    .split(/`([^`\n]+)`/)
    .map((part, index) => (index % 2 === 1 ? <code key={index}>{part}</code> : part));
}
