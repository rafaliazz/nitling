/** Sends your comments, replies and "Looks good". */

import { useEffect, useState } from "react";
import { changeThread, sendComments, sendLooksGood, writeAsText } from "../shared/api.ts";
import type { BranchDiff, Thread } from "../shared/api.ts";
import { readyToSend, withoutArrived } from "./feedback.ts";
import { readFeedback } from "./storedFeedback.ts";
import type { ChangeThread } from "./ThreadCard.tsx";

type Props = {
  id: string;
  diff: BranchDiff | undefined;
  threads: Thread[];
  unreachable: boolean;
  refresh: () => Promise<void>;
  setHint: (hint: string) => void;
};

/** What is being sent, what went wrong, and the actions of the buttons. */
export function useSending({ id, diff, threads, unreachable, refresh, setHint }: Props) {
  const [sending, setSending] = useState(false);
  const [notSent, setNotSent] = useState("");
  const [hiddenProblem, hideProblem] = useState("");
  const [sentIds, setSentIds] = useState<string[]>([]);

  useEffect(() => {
    if (!unreachable) setNotSent("");
  }, [unreachable]);

  /** Sends something, and says what was kept when it fails. */
  async function send(action: () => Promise<void>, kept: string) {
    setSending(true);
    setNotSent("");
    hideProblem("");
    setHint("");
    setSentIds([]);
    try {
      await action();
      await refresh();
    } catch (error) {
      setNotSent(`${kept} ${(error as Error).message}`);
    } finally {
      setSending(false);
    }
  }

  /**
   * Sends all finished comments, without the ones that already arrived.
   * The commit only goes along when you looked at all of it, so a part isn't stored as a review.
   */
  function sendReady() {
    const ready = readyToSend(withoutArrived(readFeedback(), threads), id);
    if (sending || ready.length === 0) return;
    send(async () => {
      await sendComments(id, diff?.isReview ? diff.commit : undefined, ready);
      setSentIds(ready.map((comment) => comment.id));
    }, "Not sent, your comments are still here.");
  }

  const toCopy = readyToSend(withoutArrived(readFeedback(), threads), id);
  const copyCount = toCopy.length + threads.filter(({ state }) => state === "sent").length;

  /**
   * Copies what no agent has yet. Nothing is sent, and nothing counts as received.
   * The browser gets a promise, because it only allows copying right after the click.
   */
  async function copyAsText() {
    setNotSent("");
    hideProblem("");
    const text = writeAsText(id, toCopy);
    const blob = text.then((text) => new Blob([text], { type: "text/plain" }));
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
      setHint(`Copied ${copyCount === 1 ? "1 comment" : `${copyCount} comments`}. Nothing was sent.`);
    } catch {
      const reason = await text.then(() => "The browser didn't allow it.", (error: Error) => error.message);
      setNotSent(`Not copied. ${reason}`);
    }
  }

  /** Changes a thread and shows the result at once. */
  const changeOwnThread: ChangeThread = async (thread, action, body) => {
    await changeThread(id, thread, action, body);
    setSentIds([]);
    await refresh();
  };

  return {
    sending,
    notSent,
    hiddenProblem,
    hideProblem,
    sentIds,
    sendReady,
    copyCount,
    copyAsText,
    sayLooksGood: () => send(() => sendLooksGood(id, diff!.commit), "Not sent."),
    sayLooksGoodAgain: (commit: string) => send(() => sendLooksGood(id, commit), "Not sent."),
    changeOwnThread,
  };
}
