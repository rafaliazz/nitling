/** A sent comment or a note, with its answers and a box to reply. */

import { useEffect, useState } from "react";
import type { FocusEvent, ReactNode } from "react";
import type { Message, Thread, ThreadAction } from "../shared/api.ts";
import { ago, describeState, isClosed, mayBeLeft, waitsForYou } from "./conversation.ts";
import { describePlace } from "../diff/lines.ts";
import type { QuotedLine } from "../diff/lines.ts";
import { MessageLine, MessageText } from "./MessageText.tsx";
import { OldLines } from "./OldLines.tsx";
import { useReply, writeReply } from "./replies.ts";
import { takeFocus } from "./sentFocus.ts";
import { isTypingIn, useTypingBox } from "./typing.ts";
import { drawEverything } from "../diff/drawing.ts";

export type ChangeThread = (thread: string, action: ThreadAction, body?: object) => Promise<void>;

type Props = { thread: Thread; lines: QuotedLine[]; note?: ReactNode; listening: boolean; change: ChangeThread };

const names = { change: "Comment", question: "Question", note: "Note" };

/**
 * A comment that is done folds to one line, but not while you use it.
 * The answer to a question is what you asked for, so that stays open until you fold or close it.
 */
export function ThreadCard({ thread, lines, note, listening, change }: Props) {
  const { id, kind, path, state, messages } = thread;
  const folds = state === "done" && (kind !== "question" || isClosed(thread));
  const [known, setKnown] = useState(thread);
  const [opened, setOpened] = useState<boolean | "until done">(folds ? isTypingIn(id) : "until done");
  const [answering, setAnswering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const reply = useReply(id);
  const typingBox = useTypingBox(id);
  const hasArrived = messages.some((message) => message.id === reply?.id);
  const text = reply && !hasArrived ? reply.text : "";
  const title = `${names[kind]} on ${describePlace(path, { ...thread, lines })}`;
  const shown = messages.filter((message) => message.text);

  if (thread !== known) {
    const isJustClosed = isClosed(thread) && !isClosed(known);
    setKnown(thread);
    const isNews = isClosed(known) || messages.length > known.messages.length;
    if (state !== "done" || (!folds && isNews)) setOpened("until done");
    else if (folds && (opened === "until done" || isJustClosed) && !text && !isInUse(id)) setOpened(false);
  }

  useEffect(() => {
    if (hasArrived) writeReply(id, "");
  }, [hasArrived, id]);

  useEffect(() => takeFocus(id, document.getElementById(threadElementId(id))), [id]);

  /** Does what a button asks. When it fails, your text stays. */
  async function act(action: ThreadAction, body?: object) {
    setBusy(true);
    setProblem("");
    try {
      await change(id, action, body);
      if (action === "close") setOpened(false);
      setAnswering(isTypingIn(id));
    } catch (error) {
      const kept = action === "reply" ? "Not sent, your answer is still here. " : "That didn't work. ";
      setProblem(kept + (error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  /** Sends the reply, if there is one. */
  function sendReply() {
    if (reply && text.trim() && !busy) act("reply", { id: reply.id, text: text.trim() });
  }

  const isWaiting = waitsForYou(thread);
  const about = {
    id: threadElementId(id),
    tabIndex: -1,
    "aria-label": title,
    onFocus: (event: FocusEvent) => 
      event.target === event.currentTarget && state === "done" && setOpened(true),
  };
  const closeButton = (
    <button className={state === "done" ? "next" : "quiet"} disabled={busy} onClick={() => act("close")}>
      Close
    </button>
  );
  const reopenButton = (
    <button className="quiet" disabled={busy} onClick={() => act("reopen")}>Reopen</button>
  );
  const shownProblem = problem && <p className="problem" role="alert">{problem}</p>;

  if (state === "done" && !opened && !text) {
    return (
      <article {...about} className={isWaiting ? "thread one-line waits" : "thread one-line"}>
        <button className="thread-line" aria-expanded={false} onClick={() => setOpened(true)}>
          <span className="state">{describeState(thread)}</span>
          <span className="thread-words">
            <MessageLine text={(isWaiting && lastAnswer(thread)) || firstMessage(thread)} />
          </span>
          <span className="muted">{title}</span>
        </button>
        {isWaiting ? closeButton : reopenButton}
        {shownProblem}
      </article>
    );
  }

  const isAnswering = answering || text !== "";
  const isLeft = mayBeLeft(thread, listening);
  return (
    <article {...about} className={isWaiting ? "thread waits" : "thread"}>
      <header>
        <span>{title}</span>
        <span className="state">{describeState(thread)}</span>
        {state === "done" && !text && (
          <button className="quiet" aria-expanded={true} onClick={() => setOpened(false)}>
            Fold
          </button>
        )}
      </header>
      {note && <OldLines note={note} quote={thread} />}
      {shown.map((message) => (
        <MessageBubble key={message.id} message={message} />
      ))}
      {isLeft && (
        <p className="muted">No answer yet, and nobody is listening. If the agent stopped, send this again.</p>
      )}
      <div className={isAnswering ? "answer open" : "answer"}>
        <textarea
          {...typingBox}
          rows={1}
          aria-label={`Reply to: ${title}`}
          placeholder="Reply"
          value={text}
          readOnly={busy}
          onFocus={() => setAnswering(true)}
          onChange={(event) => writeReply(id, event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !text) {
              setAnswering(false);
              event.currentTarget.blur();
            }
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) sendReply();
          }}
        />
        {isAnswering && (
          <button className="next" disabled={busy || !text.trim()} onClick={sendReply}>Reply</button>
        )}
        {(isWaiting || (isAnswering && !isClosed(thread))) && closeButton}
        {(isClosed(thread) || (isAnswering && state === "done")) && reopenButton}
        {(isLeft || (isAnswering && state === "received")) && (
          <button className="quiet" disabled={busy} onClick={() => act("resend")}>Send again</button>
        )}
      </div>
      {shownProblem}
    </article>
  );
}

/** Goes to a comment. All files are drawn first, because it can be in any of them. */
export function goToThread(id: string) {
  drawEverything();
  goToThreadElement(threadElementId(id));
}

/** Scrolls to a comment and puts the focus on it for the keyboard. */
export function goToThreadElement(elementId: string) {
  const element = document.getElementById(elementId);
  element?.closest("details")?.setAttribute("open", "");
  element?.scrollIntoView({ block: "center" });
  element?.focus({ preventScroll: true });
}

/** The first message with words. */
export function firstMessage({ messages }: Thread): string {
  return messages.find(({ text }) => text.trim())?.text ?? "";
}

/** The last answer from the agent with words. */
function lastAnswer({ messages }: Thread): string | undefined {
  return messages.findLast(({ author, text }) => author === "agent" && text.trim())?.text;
}

/** Says if the mouse or the focus is on it. Folding it then would move the lines you read. */
function isInUse(id: string): boolean {
  const used = [document.activeElement?.closest(".thread"), document.querySelector(".thread:hover")];
  return used.some((thread) => thread?.id === threadElementId(id));
}

/** The id of the element on the page. */
export function threadElementId(id: string): string {
  return `thread-${id}`;
}

/** One message, with who wrote it and when. */
function MessageBubble({ message: { author, text, at } }: { message: Message }) {
  return (
    <div className={`message ${author}`}>
      <p className="message-author">
        <strong>{author === "agent" ? "Agent" : "You"}</strong>{" "}
        <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>
          {ago(at)}
        </time>
      </p>
      <MessageText text={text} />
    </div>
  );
}
