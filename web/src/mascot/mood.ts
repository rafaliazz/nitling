/** How the two creatures of the logo feel. It always says something true about the branch. */

export type Mood = "asleep" | "awake" | "reading" | "waiting" | "happy" | "worried";

type Facts = {
  unreachable: boolean;
  waitingForYou: number;
  looksGood: boolean;
  answeredAfterLooksGood: boolean;
  listening: boolean;
  pickedUp: boolean;
};

/** The most important fact wins. */
export function chooseMood(facts: Facts): Mood {
  if (facts.unreachable) return "worried";
  if (facts.looksGood && !facts.answeredAfterLooksGood) return "happy";
  if (facts.waitingForYou > 0) return "waiting";
  if (facts.looksGood) return "happy";
  if (facts.listening) return "awake";
  return facts.pickedUp ? "reading" : "asleep";
}
