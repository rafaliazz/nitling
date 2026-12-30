/** Runs in its own thread, and answers one question at a time from `askWorker.ts`. */

import { findDefinition } from "./find.ts";
import { loadGrammars } from "./parsers.ts";
import type { FromWorker, Question, Spot, ToWorker } from "./messages.ts";
import { openProject } from "./project.ts";
import type { Project } from "./project.ts";
import { wasm } from "./wasm.ts";

const mostCommits = 2;
const mostInOneRequest = 200;

const parserFor = loadGrammars(wasm);
const projects = new Map<string, Project>();
const waiting = new Map<number, (value: never) => void>();
let lastRequest = 0;

/** Sends a message to the page. */
const send = (message: FromWorker) => postMessage(message);

/** Asks the page for something from the server, and waits for the answer. */
function askServer<Value>(branch: string, commit: string, question: Question): Promise<Value> {
  const asks = ++lastRequest;
  send({ asks, branch, commit, question });
  return new Promise((resolve) => waiting.set(asks, resolve));
}

/** The files at a commit. The last two commits stay in memory. */
function openCommit({ branch, commit }: Spot): Project {
  const key = `${branch} ${commit}`;
  const known = projects.get(key);
  projects.delete(key);
  const project = known ?? openProject(readerFor(branch, commit), parserFor);
  projects.set(key, project);
  const [oldest] = projects;
  if (projects.size > mostCommits) {
    oldest[1].close();
    projects.delete(oldest[0]);
  }
  return project;
}

/** The three things that `project.ts` needs to know about the files. */
function readerFor(branch: string, commit: string) {
  return {
    files: () => askServer<string[]>(branch, commit, { ask: "files" }),
    findWord: (text: string, endings: string[]) =>
      askServer<string[]>(branch, commit, { ask: "word", text, endings }),
    /** Reads files in parts. The server can send fewer than we asked, then it asks for the rest. */
    async read(paths: string[]) {
      const texts: (string | null)[] = [];
      while (texts.length < paths.length) {
        const part = paths.slice(texts.length, texts.length + mostInOneRequest);
        texts.push(...(await askServer<(string | null)[]>(branch, commit, { ask: "read", paths: part })));
      }
      return texts;
    },
  };
}

/** Answers one question. */
async function find(spot: Spot) {
  const project = openCommit(spot);
  const answer = await findDefinition(project, spot.path, spot.line, spot.column);
  project.tidyUp();
  send({ answer });
}

addEventListener("message", ({ data }: MessageEvent<ToWorker>) => {
  if ("spot" in data) return find(data.spot).catch(reportError);
  waiting.get(data.answered)?.(data.value as never);
  waiting.delete(data.answered);
});
