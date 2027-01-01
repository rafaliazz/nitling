/** The button that closes all threads of the branch, its question, and how to undo it. */

import { useRef, useState } from "react";
import type { Thread } from "../shared/api.ts";
import { closeThreads, undoClosing } from "../shared/api.ts";
import { isClosed } from "./conversation.ts";
import { useWritingIn } from "./replies.ts";
import { whatToClose } from "./whatToClose.ts";

type Props = { branch: string; threads: Thread[]; unsent: string[]; refresh: () => Promise<void> };

type Closed = { id: string; threads: string[]; kept: number };

/**
 * It only asks when an agent didn't answer yet, because undoing is one click.
 * The question covers the row, and what was in the row keeps its room, so that nothing moves.
 * The focus stays on this part of the page, because the buttons in it come and go.
 * The words have one element that is always there, or a screen reader doesn't read them when they change.
 */
export function CloseAll({ branch, threads, unsent, refresh }: Props) {
  const part = useRef<HTMLDivElement>(null);
  const [isAsking, setIsAsking] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [closed, setClosed] = useState<Closed>();
  const [problem, setProblem] = useState("");
  const { ids, waiting, kept } = whatToClose(threads, [...useWritingIn(), ...unsent]);
  const count = threads.filter((thread) => closed?.threads.includes(thread.id) && isClosed(thread)).length;

  const focus = () => part.current!.focus({ preventScroll: true });

  /** Changes the threads, and shows the result at once. */
  async function act(action: () => Promise<void>, kept: string, after: Closed | undefined) {
    focus();
    setIsAsking(false);
    setIsBusy(true);
    setProblem("");
    try {
      await action();
      await refresh();
      setClosed(after);
    } catch (error) {
      setProblem(`${kept} ${(error as Error).message}`);
    } finally {
      setIsBusy(false);
    }
  }

  /** Closes what is open right now. The id is for undoing it. */
  function close() {
    const closing = { id: crypto.randomUUID(), threads: ids, kept };
    act(() => closeThreads(branch, closing.id, ids), "Nothing was closed.", closing);
  }

  /** Every thread is again as it was before. */
  function undo() {
    act(() => undoClosing(branch, closed!.id), "They are still closed.", undefined);
  }

  /** Asks first, or goes back to the button. */
  function ask(isAsking: boolean) {
    focus();
    setIsAsking(isAsking);
  }

  /** The question. */
  function question(): string {
    const waits = waiting > 0 ? ` ${waiting} still ${waiting === 1 ? "waits" : "wait"} for an answer.` : "";
    return `Close ${countThreads(ids.length)}?${waits}`;
  }

  /** What was closed. */
  function result(): string {
    if (count === 0) return "";
    const kept = closed!.kept;
    const stays = kept > 0 ? ` ${kept} ${kept === 1 ? "stays" : "stay"} open, because you are writing there.` : "";
    return `Closed ${countThreads(count)}.${stays}`;
  }

  if (ids.length + kept + count === 0 && !isBusy && !isAsking) return null;
  const buttons = (
    <>
      {count > 0 && (
        <>
          <button className="quiet" disabled={isBusy} onClick={undo}>Undo</button>
          <button className="quiet" disabled={isBusy} onClick={() => setClosed(undefined)}>Hide</button>
        </>
      )}
      {(ids.length > 0 || (kept > 0 && count === 0)) && (
        <button
          title={ids.length === 0 ? "You are writing a reply in every open thread." : undefined}
          disabled={isBusy || ids.length === 0}
          onClick={waiting > 0 ? () => ask(true) : close}
        >
          Close all threads{ids.length > 0 && ` ${ids.length}`}
        </button>
      )}
    </>
  );
  return (
    <>
      {isAsking && <div className="close-all keeps-room"><span>{result()}</span>{buttons}</div>}
      <div
        ref={part}
        className={isAsking ? "close-all asks" : "close-all"}
        role="group"
        aria-label="Close all threads"
        tabIndex={-1}
        onKeyDown={({ key }) => key === "Escape" && isAsking && ask(false)}
      >
        <span role="status">{isAsking ? question() : result()}</span>
        {isAsking ? (
          <>
            <button className="next" disabled={ids.length === 0} onClick={close}>Close them</button>
            <button className="quiet" onClick={() => ask(false)}>Cancel</button>
          </>
        ) : buttons}
        {problem && <span className="problem" role="alert">{problem}</span>}
      </div>
    </>
  );
}

/** "1 thread" or "7 threads". */
function countThreads(count: number): string {
  return count === 1 ? "1 thread" : `${count} threads`;
}
