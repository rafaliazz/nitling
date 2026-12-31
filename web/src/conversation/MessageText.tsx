/** The text of a message. It is shown as Markdown, and never as HTML. */

import { memo } from "react";
import { Blocks } from "../markdown/MarkdownPage.tsx";
import { readMessage } from "../markdown/parts.ts";
import { writeOutHidden } from "../markdown/writeOut.ts";
import { firstWords } from "./firstWords.ts";

type Props = { text: string };

/** The whole message. When there is too much in it, you get the text as it was written. */
export const MessageText = memo(function MessageText({ text }: Props) {
  const { nodes, problem } = readMessage(text);
  return <div className="message-text">{problem ? <p>{writeOutHidden(text)}</p> : <Blocks nodes={nodes} inPart />}</div>;
});

/** The first words, for one line. Only code still looks different there. */
export const MessageLine = memo(function MessageLine({ text }: Props) {
  return writeOutHidden(firstWords(text))
    .split(/`([^`\n]+)`/)
    .map((part, index) => (index % 2 === 1 ? <code key={index}>{part}</code> : part));
});
