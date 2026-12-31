/** The list of notes from the agent, above the files. */

import type { Thread } from "../shared/api.ts";
import { isClosed } from "./conversation.ts";
import { describePlace } from "../diff/lines.ts";
import { MessageLine } from "./MessageText.tsx";
import { firstMessage, goToThread } from "./ThreadCard.tsx";

/** Each note is a link to its lines. The list goes away when you closed all of them. */
export function AgentNotes({ threads }: { threads: Thread[] }) {
  const notes = threads.filter(({ kind }) => kind === "note");
  if (notes.every(isClosed)) return null;

  return (
    <section className="agent-notes" aria-labelledby="agent-notes-title">
      <h2 id="agent-notes-title">The agent wants you to look at</h2>
      <ol>
        {notes.map((note) => (
          <li key={note.id}>
            <button className={isClosed(note) ? "closed" : ""} onClick={() => goToThread(note.id)}>
              {isClosed(note) && "Closed: "}
              <span className="muted">
                {note.path && `${note.path.split("/").pop()}, `}
                {describePlace(note.path, note)}
              </span>{" "}
              <MessageLine text={firstMessage(note)} />
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
