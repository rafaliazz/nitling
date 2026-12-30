/** The conversation of a branch, and how to say where a comment is. */

import { useLayoutEffect, useRef, useState } from "react";
import { loadThreads, Unreachable } from "../shared/api.ts";
import type { Conversation, Thread } from "../shared/api.ts";
import { rememberPlace } from "../navigation/keepPlace.ts";
import { useRepeated } from "../shared/useRepeated.ts";

const longForAnAnswer = 5 * 60_000;

/** Keeps the conversation up to date, and what you read in place. */
export function useConversation(branch: string) {
  const [conversation, setConversation] = useState<Conversation>();
  const [problem, setProblem] = useState("");
  const [unreachable, setUnreachable] = useState(false);
  const asked = useRef(0);
  const shown = useRef({ number: 0, text: "" });
  const keepPlace = useRef(() => {});

  /** An older answer that comes in late is ignored. */
  async function refresh() {
    asked.current += 1;
    const number = asked.current;
    try {
      const text = await loadThreads(branch);
      if (number < shown.current.number) return;
      if (text !== shown.current.text) {
        if (shown.current.text) keepPlace.current = rememberPlace();
        setConversation(JSON.parse(text));
      }
      shown.current = { number, text };
      setProblem("");
      setUnreachable(false);
    } catch (error) {
      if (number < shown.current.number) return;
      setUnreachable(error instanceof Unreachable);
      setProblem(`Can't update the conversation. ${(error as Error).message}`);
    }
  }

  useLayoutEffect(() => {
    keepPlace.current();
    const frame = requestAnimationFrame(() => keepPlace.current());
    return () => cancelAnimationFrame(frame);
  }, [conversation]);

  useRepeated(refresh);
  return { conversation, problem: unreachable ? "" : problem, unreachable, refresh };
}

/** Says if the agent answered or finished, and you didn't look at it yet. */
export function waitsForYou({ state, doneBy }: Thread): boolean {
  return state === "answered" || doneBy === "agent";
}

/** Says if you closed it. Done by the agent isn't the same. */
export function isClosed({ doneBy }: Pick<Thread, "doneBy">): boolean {
  return doneBy === "reviewer";
}

/** The state in a few words. */
export function describeState({ kind, state, doneBy, receivedAt, messages }: Thread): string {
  if (state === "done") return isClosed({ doneBy }) ? "Closed" : "Done";
  if (state === "sent") return "Sent";
  if (state === "received") return receivedAt ? `Picked up ${ago(receivedAt)}` : "Picked up";
  const isNew = kind === "note" && messages.every(({ author }) => author === "agent");
  return isNew ? "From the agent" : "Answered";
}

/** Says if the agent that got this has probably stopped. Then you can send it again. */
export function mayBeLeft({ state, receivedAt }: Thread, listening: boolean): boolean {
  return state === "received" && !listening && Date.now() - (receivedAt ?? 0) > longForAnAnswer;
}

/** What happened to the comments you just sent. */
export function describeSent(ids: string[], threads: Thread[], listening: boolean): string {
  if (ids.length === 0) return "";
  const comments = ids.length === 1 ? "comment" : `${ids.length} comments`;
  const isWaiting = ids.some((id) => {
    const thread = threads.find((known) => known.id === id);
    return !thread || thread.state === "sent";
  });
  if (!isWaiting) return `The agent received your ${comments}.`;
  if (listening) return `Your ${comments} went to the agent.`;
  return `Saved your ${comments}. An agent gets ${ids.length === 1 ? "it" : "them"} when it asks.`;
}

/** "5 min ago" or "just now". */
export function ago(time: number): string {
  const duration = lasted(time);
  return duration ? `${duration} ago` : "just now";
}

/** How long ago something was. Empty when it is less than a minute. */
export function lasted(time: number): string {
  const minutes = Math.floor((Date.now() - time) / 60_000);
  if (minutes < 1) return "";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}
