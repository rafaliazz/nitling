/** Answers every question about the code once, and never goes round in circles. */

import type { Project } from "./project.ts";

const mostSteps = 4000;

/**
 * Code can point to itself, like a type that is made of itself.
 * A question that is already being answered gives nothing, and so do too many steps.
 */
export function onceEach({ answers }: Project) {
  const busy = new Set<string>();
  let steps = 0;

  /** Gives the known answer, or works it out. */
  return async function once<T>(question: string, work: () => Promise<T>): Promise<T | undefined> {
    if (answers.has(question)) return answers.get(question) as T;
    steps += 1;
    if (busy.has(question) || steps > mostSteps) return undefined;
    busy.add(question);
    try {
      const answer = await work();
      if (steps <= mostSteps) answers.set(question, answer);
      return answer;
    } finally {
      busy.delete(question);
    }
  };
}
