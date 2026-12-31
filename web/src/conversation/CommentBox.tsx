/** A comment that you didn't send yet. */

import { useEffect, useId, useRef } from "react";
import type { MouseEvent, ReactNode } from "react";
import type { Comment, FeedbackAction } from "./feedback.ts";
import { describePlace } from "../diff/lines.ts";
import type { QuotedLine } from "../diff/lines.ts";
import { MessageText } from "./MessageText.tsx";
import { OldLines } from "./OldLines.tsx";
import { followFocus, takeFocus } from "./sentFocus.ts";
import { useTypingBox } from "./typing.ts";
import type { SendingOne } from "./useSending.ts";

type Props = {
  comment: Comment;
  lines: QuotedLine[];
  draft: string | undefined;
  sending: SendingOne;
  dispatch: (action: FeedbackAction) => void;
  note?: ReactNode;
  hint?: ReactNode;
};

const kinds = [
  { kind: "change", name: "Change" },
  { kind: "question", name: "Question" },
] as const;

/** The box to write in, or the finished comment with Send, Edit and Delete. */
export function CommentBox({ comment, lines, draft, sending, dispatch, note, hint }: Props) {
  const { id, text, kind } = comment;
  const textareaId = useId();
  const typingBox = useTypingBox(id);
  const editing = draft !== undefined;
  const place = describePlace(comment.path, { ...comment, lines });
  const isOnItsWay = sending.onTheirWay.includes(id);
  const problem = sending.problems[id];
  const sendButton = useRef<HTMLButtonElement>(null);
  const title = `${kind === "question" ? "Question" : "Comment"} on ${place}`;

  useEffect(() => {
    if (problem) takeFocus(id, sendButton.current);
  }, [problem, id]);

  /** Sends only this comment, also when you were still writing it. */
  function send({ currentTarget }: MouseEvent<HTMLButtonElement>) {
    followFocus(id, currentTarget);
    if (editing) dispatch({ type: "add", id });
    sending.send(id);
  }

  if (!editing) {
    return (
      <div className="comment unsent-comment">
        {note && <OldLines note={note} quote={comment} />}
        <div className="comment-top">
          <p className="comment-lines">{title}</p>
          <span className="state">{isOnItsWay ? "Sending…" : "Not sent yet"}</span>
        </div>
        <MessageText text={text} />
        <div className="comment-buttons">
          <button ref={sendButton} className="quiet" disabled={isOnItsWay} onClick={send}>Send</button>
          <button className="quiet" disabled={isOnItsWay} onClick={() => dispatch({ type: "edit", id })}>Edit</button>
          <button className="quiet" disabled={isOnItsWay} onClick={() => dispatch({ type: "delete", id })}>Delete</button>
        </div>
        {problem && <p className="problem" role="alert">{problem}</p>}
      </div>
    );
  }

  return (
    <div
      className="comment"
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || !draft.trim()) return;
        event.preventDefault();
        (document.activeElement as HTMLElement).blur();
        dispatch({ type: "add", id });
      }}
    >
      {note && <OldLines note={note} quote={comment} />}
      <div className="comment-top">
        <label className="comment-lines" htmlFor={textareaId}>
          {title}
        </label>
        <fieldset className="kinds">
          <legend className="visually-hidden">What do you want?</legend>
          {kinds.map((choice) => (
            <label key={choice.kind}>
              <input
                type="radio"
                name={`kind ${textareaId}`}
                checked={kind === choice.kind}
                onChange={() => dispatch({ type: "choose", id, kind: choice.kind })}
              />
              {choice.name}
            </label>
          ))}
        </fieldset>
      </div>
      <textarea
        id={textareaId}
        {...typingBox}
        rows={3}
        value={draft}
        onChange={(event) => dispatch({ type: "write", id, text: event.target.value })}
      />
      {hint}
      {kind === "question" && (
        <p className="muted">The agent answers and doesn't change code for it.</p>
      )}
      <div className="comment-buttons">
        <button
          className="next"
          disabled={!draft.trim()}
          onClick={() => dispatch({ type: "add", id })}
        >
          {text ? "Save comment" : "Add comment"}
        </button>
        <button className="quiet" disabled={!draft.trim() || isOnItsWay} onClick={send}>Send now</button>
        <button className="quiet" onClick={() => dispatch({ type: "cancel", id })}>Cancel</button>
      </div>
    </div>
  );
}
