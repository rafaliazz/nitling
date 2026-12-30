/** The card at the top left that says how the branch is doing. */

import { useState } from "react";
import type { ReactNode } from "react";
import type { Branch, Thread } from "../shared/api.ts";
import { ago, waitsForYou } from "../conversation/conversation.ts";
import { chooseMood } from "./mood.ts";
import type { Mood } from "./mood.ts";
import { Mascot } from "./Mascot.tsx";
import { isEverythingStored } from "../conversation/storedFeedback.ts";

type Props = {
  branch: Branch;
  threads: Thread[] | undefined;
  looksGoodAt: number | undefined;
  sayLooksGoodAgain: (() => void) | undefined;
  unreachable: boolean;
  hint: string;
  sent: string;
  goToWaiting: () => void;
};

/** The face and the words always say the same, so nobody has to guess from the face. */
export function BranchState({
  branch,
  threads = [],
  looksGoodAt,
  sayLooksGoodAgain,
  unreachable,
  hint,
  sent,
  goToWaiting,
}: Props) {
  const { listening, pickedUpAt } = branch;
  const waiting = threads.filter(waitsForYou);
  const has = (state: Thread["state"]) => threads.some((thread) => thread.state === state);
  const mood = chooseMood({
    unreachable,
    waitingForYou: waiting.length,
    looksGood: looksGoodAt !== undefined,
    answeredAfterLooksGood: waiting.some(({ messages }) => (messages.at(-1)?.at ?? 0) > (looksGoodAt ?? 0)),
    listening,
    pickedUp: !has("sent") && has("received") && pickedUpAt !== null,
  });
  const presence = listening ? "An agent is listening" : "Nobody is listening";

  const words: Record<Mood, [title: ReactNode, detail: ReactNode]> = {
    worried: ["Nitling stopped", whatHappensToComments()],
    waiting: [
      <button className="link" title="Go to the next one (a)" onClick={goToWaiting}>
        {countWaiting(waiting)} for you
      </button>,
      `${presence}.`,
    ],
    happy: [
      "You said it looks good",
      <>
        This isn't approval to push.{" "}
        {sayLooksGoodAgain && (
          <button
            className="link"
            title="An agent received this. Send it again if that agent stopped."
            onClick={sayLooksGoodAgain}
          >
            Send again
          </button>
        )}
      </>,
    ],
    awake: [presence, "Your comments go straight to it."],
    reading: [
      <>Picked up <span aria-live="off">{ago(pickedUpAt ?? 0)}</span></>,
      "No answer yet.",
    ],
    asleep: [presence, "Your comments wait until an agent asks for them."],
  };
  const [title, detail] = words[mood];
  const isQuiet = mood === "asleep" || mood === "awake" || mood === "reading";
  const showsSent = isQuiet || (mood === "waiting" && has("sent"));
  const news = mood === "worried" ? "" : hint || (showsSent ? sent : "");

  return (
    <StateCard
      mood={mood}
      count={waiting.length}
      title={title}
      detail={news || detail}
    />
  );
}

type CardProps = { mood: Mood; count: number; title: ReactNode; detail: ReactNode };

/** The two creatures only move when there is news, and not when the page is drawn again. */
function StateCard({ mood, count, title, detail }: CardProps) {
  const [shown, setShown] = useState({ mood, count, moves: false });
  if (shown.mood !== mood || shown.count !== count) {
    setShown({ mood, count, moves: shown.mood !== mood || count > shown.count });
  }

  return (
    <div className="branch-state">
      <Mascot key={`${mood} ${count}`} mood={mood} moves={shown.moves} />
      <div role="status">
        <p className="muted">Nitling</p>
        <strong>{title}</strong>
        <p className="muted">{detail}</p>
      </div>
    </div>
  );
}

/** Says if your unsent comments are safe. */
export function whatHappensToComments(): string {
  return isEverythingStored()
    ? "Your unsent comments are safe in this browser."
    : "This browser can't store your comments. Keep this page open.";
}

/** Counts the answers and the notes that wait for you. */
function countWaiting(waiting: Thread[]): string {
  const notes = waiting.filter(({ kind, messages }) =>
    kind === "note" && messages.every(({ author }) => author === "agent"),
  ).length;
  const answers = waiting.length - notes;
  const count = (number: number, word: string) => `${number} ${word}${number === 1 ? "" : "s"}`;
  return [answers && count(answers, "answer"), notes && count(notes, "note")].filter(Boolean).join(", ");
}
