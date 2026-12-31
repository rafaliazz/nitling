/** Comments that have no file in this diff. */

import { CommentBox } from "./CommentBox.tsx";
import type { Quote } from "../diff/lines.ts";
import type { Thread } from "../shared/api.ts";
import type { Discussion } from "./placedQuotes.tsx";
import { ThreadCard } from "./ThreadCard.tsx";

type Props = {
  discussion: Discussion;
  hasDiff: boolean;
  isPart: boolean;
  openInCode: (path: string, line: number, quote: string) => void;
};

/** Shown above the files, so that a comment on another file isn't hidden. */
export function QuotesAtTop({ discussion, hasDiff, isPart, openInCode }: Props) {
  const { comments, drafts, threads, changeThread, sending, dispatch, listening } = discussion;
  if (comments.length + threads.length === 0) return null;

  /** Says why the comment is here, with a button to open its lines. */
  function note({ id, path, lines }: Quote & { id: string; path: string }) {
    if (!path) return undefined;
    if (!hasDiff) return `${path} can't be shown now.`;
    const line = lines.findLast((quoted) => quoted.new !== null)?.new;
    return (
      <>
        {path} isn't in this diff.{" "}
        {line && <button onClick={() => openInCode(path, line, id)}>Open in Code</button>}
      </>
    );
  }

  /** One thread, with the reason why it is up here. */
  const showThread = (thread: Thread) => (
    <ThreadCard
      key={thread.id}
      thread={thread}
      lines={thread.lines}
      note={note(thread)}
      listening={listening}
      change={changeThread}
    />
  );
  const elsewhere = isPart ? threads.filter(({ path }) => path) : [];
  const count = elsewhere.length === 1 ? "1 comment" : `${elsewhere.length} comments`;

  return (
    <section className="file-card" aria-label="Comments without a file">
      {threads.filter((thread) => !elsewhere.includes(thread)).map(showThread)}
      {elsewhere.length > 0 && (
        <details className="elsewhere">
          <summary>{count} on files outside this part</summary>
          {elsewhere.map(showThread)}
        </details>
      )}
      {comments.map((comment) => (
        <CommentBox
          key={comment.id}
          comment={comment}
          lines={comment.lines}
          draft={drafts[comment.id]}
          sending={sending}
          dispatch={dispatch}
          note={note(comment)}
        />
      ))}
    </section>
  );
}
