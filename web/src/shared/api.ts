/** Every call to the server, and the types of what it sends back. */

import type { Comment } from "../conversation/feedback.ts";
import type { Quote } from "../diff/lines.ts";
import type { Range } from "../timeline/timeline.ts";

export type ChangedFile = {
  path: string;
  status: string;
  oldPath: string | null;
  oldText: string | null;
  newText: string | null;
  oldPicture: boolean;
  newPicture: boolean;
  note: string | null;
  leftOut: boolean;
  escapedPath: string | null;
  hidden: { count: number; lines: { line: number; text: string }[] } | null;
};

export type Since = { commit: string; replayed: boolean; problem: string | null };

export type BranchDiff = {
  base: string;
  commit: string;
  oldCommit: string | null;
  files: ChangedFile[];
  since: Since | null;
  isReview: boolean;
};

export type RewrittenBlock = {
  start: number;
  end: number;
  by: string;
  now: { path: string | null; line: number; isRemoved: boolean };
};

export type Rewritten = { commit: string; files: Map<string, RewrittenBlock[]> };

export type Commit = {
  hash: string;
  at: number;
  subject: string;
  lines: { added: number; removed: number } | null;
};

export type Commits = { tip: string; commits: Commit[]; cutOff: boolean };

export type ReviewMoment = { commit: string; at: number; looksGood: boolean; waiting: boolean };

export type Listener = { key: string; name: string; agent: string; folder: string; since: number };

export type Branch = {
  id: string;
  title: string;
  repo: string;
  repoFolder: string;
  name: string;
  base: string;
  commit: string | null;
  problem: string | null;
  listening: boolean;
  listener: Listener | null;
  pickedUpAt: number | null;
  waitingForYou: number;
  addedAt: number;
  stackedOn: string | null;
  belowMovedOn: boolean;
};

export type Message = {
  id: string;
  author: "reviewer" | "agent";
  text: string;
  at: number;
};

export type Thread = Quote & {
  id: string;
  kind: "change" | "question" | "note";
  path: string;
  commit: string;
  state: "sent" | "received" | "answered" | "done";
  doneBy: "reviewer" | "agent" | null;
  receivedAt: number | null;
  messages: Message[];
};

export type Conversation = {
  threads: Thread[];
  reviews: ReviewMoment[];
};

export type ThreadAction = "reply" | "close" | "reopen" | "resend";

export type CodeFile = { text: string | null; picture: boolean; note: string | null };

export type Match = { path: string; line: number; text: string };

export type SearchResult = { matches: Match[]; cutOff: string | null };

export type CodeQuestion = { commit: string } & (
  | { ask: "files" }
  | { ask: "file"; path: string }
  | { ask: "picture"; path: string }
  | { ask: "search"; text: string; word?: boolean }
  | { ask: "read"; paths: string[] }
  | { ask: "word"; text: string; endings: string[] }
);

let secret = secretIn(document);

/** The secret that the server puts in the page. The server wants it back with every call. */
function secretIn(page: Document): string {
  return page.querySelector<HTMLMetaElement>('meta[name="nitling-secret"]')?.content ?? "";
}

/** The server isn't there, which is not the same as an answer with a problem. */
export class Unreachable extends Error {}

/** Calls the server, and tells "not there" from other errors. */
async function reach(path: string, options?: RequestInit): Promise<Response> {
  try {
    return await fetch(path, options);
  } catch {
    throw new Unreachable("Nitling can't be reached.");
  }
}

/**
 * After Nitling was started again it has a new secret.
 * Then this reads the secret from the new page and tries once more, so an open tab keeps working.
 */
async function call(path: string, options: RequestInit = {}): Promise<Response> {
  const ask = () => reach(path, { ...options, headers: { "X-Nitling-Secret": secret } });
  let response = await ask();
  if (response.status === 403) {
    const page = await (await reach("/")).text();
    secret = secretIn(new DOMParser().parseFromString(page, "text/html"));
    response = await ask();
  }
  if (!response.ok) throw new Error(await response.text());
  return response;
}

/** The branches on the page. */
export async function listBranches(): Promise<Branch[]> {
  return (await call("/api/branches")).json();
}

/** The commits of a branch, for the timeline. */
export async function loadCommits(id: string): Promise<Commits> {
  return (await call(`${branchPath(id)}/commits`)).json();
}

/** The changed files between two commits. Without them it is the whole branch. */
export async function loadDiff(id: string, { from, to }: Partial<Range>): Promise<BranchDiff> {
  const points = [to && `to=${to}`, from && `from=${from}`].filter(Boolean).join("&");
  return (await call(`${branchPath(id)}/diff?${points}`)).json();
}

/** The lines that a branch higher in the stack rewrites. */
export async function loadRewritten(id: string, commit: string): Promise<Rewritten> {
  const answer = await (await call(`${branchPath(id)}/rewritten/${commit}`)).json();
  return { ...answer, files: new Map(Object.entries(answer.files)) };
}

/** How many files in the folder of the branch aren't committed. Nothing when the server can't tell. */
export async function countUncommitted(id: string): Promise<number | null> {
  return (await call(`${branchPath(id)}/uncommitted`)).json();
}

/** The conversation as text, so it is easy to see if anything changed. */
export async function loadThreads(id: string): Promise<string> {
  return (await call(`${branchPath(id)}/threads`)).text();
}

/** Only the moments when you sent something. */
export async function loadReviews(id: string): Promise<ReviewMoment[]> {
  return JSON.parse(await loadThreads(id)).reviews;
}

/** Asks something about the code at one commit. */
export async function askCode<Answer>(id: string, question: CodeQuestion): Promise<Answer> {
  return (await sendQuestion(id, question)).json();
}

/** The bytes of a picture. An SVG comes as plain text. */
export async function readPicture(id: string, commit: string, path: string): Promise<Blob> {
  return (await sendQuestion(id, { commit, ask: "picture", path })).blob();
}

/** Sends a question about the code. */
function sendQuestion(id: string, question: CodeQuestion): Promise<Response> {
  return call(`${branchPath(id)}/code`, { method: "POST", body: JSON.stringify(question) });
}

/** Sends comments, with the commit that you were looking at. */
export async function sendComments(
  id: string,
  shownCommit: string | undefined,
  comments: Comment[],
): Promise<void> {
  await post(`${branchPath(id)}/comments`, { commit: shownCommit, comments: comments.map(withoutOwn) });
}

/** The text that an agent would get, of these comments and the ones that no agent has received. */
export async function writeAsText(id: string, comments: Comment[]): Promise<string> {
  const body = JSON.stringify({ comments: comments.map(withoutOwn) });
  return (await call(`${branchPath(id)}/as-text`, { method: "POST", body })).text();
}

/** A comment without what only the browser needs. */
function withoutOwn({ branch: _branch, created: _created, ...comment }: Comment) {
  return comment;
}

/** Answers, closes, opens or sends a comment again. */
export async function changeThread(
  id: string,
  thread: string,
  action: ThreadAction,
  body: object = {},
): Promise<void> {
  await post(`${branchPath(id)}/threads/${encodeURIComponent(thread)}/${action}`, body);
}

/** Closes these threads in one go. The id is for undoing it. */
export async function closeThreads(id: string, closing: string, threads: string[]): Promise<void> {
  await post(`${branchPath(id)}/threads/close-all`, { id: closing, threads });
}

/** Undoes closing them, so every thread is as it was before. */
export async function undoClosing(id: string, closing: string): Promise<void> {
  await post(`${branchPath(id)}/threads/undo-close-all`, { id: closing });
}

/** Tells the agent that the code at this commit is fine. */
export async function sendLooksGood(id: string, commit: string): Promise<void> {
  await post(`${branchPath(id)}/looks-good`, { commit });
}

/** Sends something to the server. */
async function post(path: string, body: object): Promise<void> {
  await call(path, { method: "POST", body: JSON.stringify(body) });
}

/** The address of a branch on the server. */
function branchPath(id: string): string {
  return `/api/branches/${encodeURIComponent(id)}`;
}
