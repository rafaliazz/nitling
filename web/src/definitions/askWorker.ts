/**
 * Asks the worker where a name is made.
 * The worker reads the code outside of the page's own thread, so the page never freezes.
 */

import { askCode } from "../shared/api.ts";
import type { Answer } from "./find.ts";
import type { FromWorker, Spot, ToWorker } from "./messages.ts";

type Lookup = { spot: Spot; resolve: (answer: Answer) => void; reject: (problem: Error) => void };

const longestLookup = 10_000;

let worker: Worker | undefined;
let running: Lookup | undefined;
let next: Lookup | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Looks one name up at a time. Of the ones that wait, only the newest is kept and the others end. */
export function findPlaces(spot: Spot): Promise<Answer> {
  return new Promise((resolve, reject) => {
    next?.reject(new Error("You looked up another name."));
    next = { spot, resolve, reject };
    if (!running) startNext();
  });
}

/** Gives the worker the next name. It is stopped when that takes too long. */
function startNext() {
  clearTimeout(timer);
  running = next;
  next = undefined;
  if (!running) return;
  worker ??= startWorker();
  timer = setTimeout(() => stop("Looking this up took too long, so it was stopped."), longestLookup);
  tell(worker, { spot: running.spot });
}

/** Starts the worker, and passes its questions on to the server. */
function startWorker(): Worker {
  const started = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  started.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    if ("asks" in data) return passOn(started, data);
    running?.resolve(data.answer);
    startNext();
  };
  started.onerror = () => stop("Looking this up didn't work. Try again.");
  return started;
}

/** Ends the worker and says why. The next name gets a new one. */
function stop(problem: string) {
  worker?.terminate();
  worker = undefined;
  running?.reject(new Error(problem));
  startNext();
}

/** Asks the server for the worker, because only the page has the secret. */
async function passOn(to: Worker, { asks, branch, commit, question }: Extract<FromWorker, { asks: number }>) {
  try {
    tell(to, { answered: asks, value: await askCode(branch, { commit, ...question }) });
  } catch (error) {
    if (to === worker) stop((error as Error).message);
  }
}

/** Sends a message to the worker. */
function tell(to: Worker, message: ToWorker) {
  to.postMessage(message);
}
