/** Sends your comments, replies and "Looks good". */

import { useEffect, useState } from "react";
import { changeThread, sendComments, sendLooksGood, writeAsText } from "../shared/api.ts";
import type { BranchDiff, Thread } from "../shared/api.ts";
import { readyToSend, withoutArrived } from "./feedback.ts";
import { readFeedback } from "./storedFeedback.ts";
import type { Comment } from "./feedback.ts";
import type { ChangeThread } from "./ThreadCard.tsx";

type Props = {
  id: string;
  diff: BranchDiff | undefined;
  threads: Thread[];
  unreachable: boolean;
  refresh: () => Promise<void>;
  setHint: (hint: string) => void;
};

/** What the box of a comment needs to send it, and to say how that goes. */
export type SendingOne = {
  onTheirWay: string[];
  problems: Record<string, string>;
  send: (comment: string) => void;
};

/**
 * What is being sent, what went wrong, and the actions of the buttons.
 * On their way are the ids of comments, or the commit of a "Looks good".
 */
export function useSending({ id, diff, threads, unreachable, refresh, setHint }: Props) {
  const [onTheirWay, setOnTheirWay] = useState<string[]>([]);
  const [notSent, setNotSent] = useState("");
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [hiddenProblem, hideProblem] = useState("");
  const [sentIds, setSentIds] = useState<string[]>([]);

  useEffect(() => {
    if (unreachable) return;
    setNotSent("");
    setProblems({});
  }, [unreachable]);

  /** Sends something, and gives the reason when it fails. */
  async function send(ids: string[], action: () => Promise<void>, sayWhyNot: (reason: string) => void) {
    setOnTheirWay((others) => [...others, ...ids]);
    setNotSent("");
    setProblems((known) => Object.fromEntries(Object.entries(known).filter(([id]) => !ids.includes(id))));
    hideProblem("");
    setHint("");
    setSentIds([]);
    try {
      await action();
      await refresh();
    } catch (error) {
      sayWhyNot((error as Error).message);
    } finally {
      setOnTheirWay((others) => others.filter((other) => !ids.includes(other)));
    }
  }

  /** The finished comments, without the ones that already arrived or are on their way. */
  const findReady = () => readyToSend(withoutArrived(readFeedback(), threads), id, onTheirWay);

  /** Sends these comments. With a commit, it counts as a review of everything up to there. */
  function sendThese(comments: Comment[], commit: string | undefined, sayWhyNot: (reason: string) => void) {
    if (comments.length === 0) return;
    const ids = comments.map((comment) => comment.id);
    send(ids, async () => {
      await sendComments(id, commit, comments);
      setSentIds(ids);
    }, sayWhyNot);
  }

  /** The commit only goes along when you looked at all of it, so a part isn't stored as a review. */
  function sendAll() {
    sendThese(findReady(), diff?.isReview ? diff.commit : undefined, (reason) =>
      setNotSent(`Not sent, your comments are still here. ${reason}`),
    );
  }

  /** Sends one comment in the middle of a review. No commit goes along, because you didn't finish that review. */
  function sendOne(comment: string) {
    sendThese(findReady().filter((ready) => ready.id === comment), undefined, (reason) =>
      setProblems((others) => ({ ...others, [comment]: `Not sent, your comment is still here. ${reason}` })),
    );
  }

  /** Tells the agent that the code at this commit is fine. */
  function sayLooksGood(commit: string) {
    send([commit], () => sendLooksGood(id, commit), (reason) => setNotSent(`Not sent. ${reason}`));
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

  /** Shows threads that you changed. What was said about the comments you sent isn't news any more. */
  async function refreshThreads() {
    setSentIds([]);
    await refresh();
  }

  /** Changes a thread and shows the result at once. */
  const changeOwnThread: ChangeThread = async (thread, action, body) => {
    await changeThread(id, thread, action, body);
    await refreshThreads();
  };

  return {
    isSending: onTheirWay.length > 0,
    one: { onTheirWay, problems, send: sendOne } satisfies SendingOne,
    notSent,
    hiddenProblem,
    hideProblem,
    sentIds,
    readyCount: findReady().length,
    sendAll,
    copyCount,
    copyAsText,
    sayLooksGood,
    changeOwnThread,
    refreshThreads,
  };
}
