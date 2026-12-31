/** Comments that you didn't send yet, and how each action changes them. */

import type { Thread } from "../shared/api.ts";
import type { Quote } from "../diff/lines.ts";

export type Comment = Quote & {
  id: string;
  branch: string;
  kind: "change" | "question";
  path: string;
  commit: string;
  text: string;
  created: number;
};

export type StoredComment = { comment: Comment; draft?: string };

export type Feedback = { comments: Comment[]; drafts: Record<string, string> };

export type FeedbackAction =
  | { type: "open"; comment: Comment }
  | { type: "otherTab"; id: string; stored: StoredComment | null }
  | { type: "write"; id: string; text: string }
  | { type: "add" | "edit" | "cancel" | "delete"; id: string }
  | { type: "choose"; id: string; kind: Comment["kind"] }
  | { type: "arrived"; threads: Thread[] };

/**
 * Gives the comments after an action, and leaves the old ones as they were.
 * Opening a new comment takes away an empty one in the same file.
 */
export function changeFeedback(feedback: Feedback, action: FeedbackAction): Feedback {
  const { comments, drafts } = feedback;
  switch (action.type) {
    case "open": {
      const { id, branch, path } = action.comment;
      const kept = comments.filter(
        (comment) => comment.branch !== branch || comment.path !== path || hasText(feedback, comment),
      );
      return { comments: [...kept, action.comment], drafts: { ...drafts, [id]: "" } };
    }
    case "otherTab": {
      const { id, stored } = action;
      const others = comments.filter((comment) => comment.id !== id);
      const otherDrafts = withoutDraft(drafts, id);
      if (!stored) return { comments: others, drafts: otherDrafts };
      const { comment, draft } = stored;
      return {
        comments: [...others, comment].sort((first, second) => first.created - second.created),
        drafts: draft === undefined ? otherDrafts : { ...otherDrafts, [id]: draft },
      };
    }
    case "write":
      return { comments, drafts: { ...drafts, [action.id]: action.text } };
    case "choose":
      return {
        comments: comments.map((comment) =>
          comment.id === action.id ? { ...comment, kind: action.kind } : comment,
        ),
        drafts,
      };
    case "add":
      return {
        comments: comments.map((comment) =>
          comment.id === action.id ? { ...comment, text: drafts[action.id].trim() } : comment,
        ),
        drafts: withoutDraft(drafts, action.id),
      };
    case "edit": {
      const comment = comments.find(({ id }) => id === action.id)!;
      return { comments, drafts: { ...drafts, [action.id]: comment.text } };
    }
    case "cancel":
      return {
        comments: comments.filter(({ id, text }) => id !== action.id || text),
        drafts: withoutDraft(drafts, action.id),
      };
    case "delete":
      return {
        comments: comments.filter(({ id }) => id !== action.id),
        drafts: withoutDraft(drafts, action.id),
      };
    case "arrived":
      return withoutArrived(feedback, action.threads);
  }
}

/**
 * Takes away the comments that the server has, with exactly the same text.
 * Only then is it safe, so a comment isn't lost when sending fails halfway.
 */
export function withoutArrived(feedback: Feedback, threads: Thread[]): Feedback {
  const kept = feedback.comments.filter(
    ({ id, text }) =>
      id in feedback.drafts ||
      !threads.some(
        (thread) =>
          thread.id === id &&
          thread.messages.some((message) => message.author === "reviewer" && message.text === text),
      ),
  );
  return kept.length === feedback.comments.length ? feedback : { ...feedback, comments: kept };
}

/** A new comment. The page makes the id, so sending it twice stores it once. */
export function newComment(branch: string, commit: string, path: string, quote: Quote): Comment {
  const id = crypto.randomUUID();
  return { ...quote, id, branch, commit, path, kind: "change", text: "", created: Date.now() };
}

/** The comments that you added and are not writing in any more, without the ones that are on their way. */
export function readyToSend({ comments, drafts }: Feedback, branch: string, onTheirWay: string[] = []): Comment[] {
  return comments.filter(({ id, branch: own }) => own === branch && !(id in drafts) && !onTheirWay.includes(id));
}

/** How many comments have text and are not sent. */
export function countUnsent(feedback: Feedback, branch: string): number {
  const own = feedback.comments.filter((comment) => comment.branch === branch);
  return own.filter((comment) => hasText(feedback, comment)).length;
}

/** Says if there is something in it that you wrote. */
function hasText({ drafts }: Feedback, { id, text }: Comment): boolean {
  return Boolean(text || drafts[id]?.trim());
}

/** The drafts without this one. */
function withoutDraft(drafts: Record<string, string>, id: string): Record<string, string> {
  const { [id]: _removed, ...others } = drafts;
  return others;
}
