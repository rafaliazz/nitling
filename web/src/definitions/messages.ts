/** What the page and the worker say to each other. */

import type { CodeQuestion } from "../shared/api.ts";
import type { Answer } from "./find.ts";

export type Spot = { branch: string; commit: string; path: string; line: number; column: number };

type AskFor<What> = Extract<CodeQuestion, { ask: What }>;

export type Question = Omit<AskFor<"files">, "commit"> | Omit<AskFor<"read">, "commit"> | Omit<AskFor<"word">, "commit">;

export type ToWorker = { spot: Spot } | { answered: number; value: unknown };

export type FromWorker =
  | { answer: Answer }
  | { asks: number; branch: string; commit: string; question: Question };
