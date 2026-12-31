/** Puts comments and threads on their lines, for Changes and for Code. */

import { useMemo, useRef } from "react";
import type { Dispatch, ReactNode } from "react";
import type { Thread } from "../shared/api.ts";
import { CommentBox } from "./CommentBox.tsx";
import type { Comment, FeedbackAction } from "./feedback.ts";
import type { Quote, QuotedLine } from "../diff/lines.ts";
import { findPlaces, findPlacesInFile } from "./placement.ts";
import type { Place } from "./placement.ts";
import { ThreadCard } from "./ThreadCard.tsx";
import type { ChangeThread } from "./ThreadCard.tsx";
import type { SendingOne } from "./useSending.ts";

export type Discussion = {
  comments: Comment[];
  drafts: Record<string, string>;
  threads: Thread[];
  changeThread: ChangeThread;
  sending: SendingOne;
  dispatch: Dispatch<FeedbackAction>;
  isNewest: boolean;
  listening: boolean;
};

/** The same discussion, with only the comments that you want. */
export function onlyWhere(
  discussion: Discussion,
  isWanted: (quote: { path: string }) => boolean,
): Discussion {
  const { comments, threads } = discussion;
  return { ...discussion, comments: comments.filter(isWanted), threads: threads.filter(isWanted) };
}

/** The place of every comment, and a function to show one. */
export function usePlacedQuotes(
  { comments, drafts, threads, changeThread, sending, dispatch, isNewest, listening }: Discussion,
  lines: QuotedLine[],
  view: Quote["view"],
  closeSelection: () => void,
  hintFor?: (lines: QuotedLine[]) => ReactNode,
  commit = "",
) {
  const hasLines = lines.length > 0;
  const firstSeen = useRef(new Map<string, number>());
  const quotes = inFirstSeenOrder([...comments, ...threads], firstSeen.current);
  const quotedIds = quotes.map(({ id }) => id).join(" ");
  const places = useMemo(
    () => (view === "code" ? findPlacesInFile(quotes, lines, commit) : findPlaces(quotes, lines)),
    [lines, quotedIds, commit],
  );

  /** A thread, or the box of a comment that isn't sent yet. */
  function show(id: string) {
    const place = places.get(id);
    if (!place) return null;
    const { lines, changed, isGuess } = place;
    const thread = threads.find((candidate) => candidate.id === id);
    const comment = comments.find((candidate) => candidate.id === id);
    const quote = comment ?? thread;
    const note = changed && quote ? whyNotFound(quote, view, isNewest, isGuess, hasLines) : undefined;
    if (thread && !comment) {
      return (
        <ThreadCard key={id} thread={thread} lines={lines} note={note} listening={listening} change={changeThread} />
      );
    }
    if (!comment) return null;
    return (
      <CommentBox
        key={id}
        comment={comment}
        lines={lines}
        draft={drafts[id]}
        sending={sending}
        note={note}
        hint={changed ? undefined : hintFor?.(lines)}
        dispatch={(action) => {
          if (action.type === "add" || action.type === "cancel") closeSelection();
          dispatch(action);
        }}
      />
    );
  }

  return { quotes, places, show };
}

/**
 * Keeps the order when a comment becomes a thread.
 * Otherwise the box you type in would move and lose its focus.
 */
function inFirstSeenOrder<T extends { id: string }>(items: T[], seen: Map<string, number>): T[] {
  items.forEach(({ id }) => seen.has(id) || seen.set(id, seen.size));
  return items.sort((a, b) => seen.get(a.id)! - seen.get(b.id)!);
}

/** Why a comment isn't on its own lines. */
function whyNotFound(
  quote: Quote,
  view: Quote["view"],
  isNewest: boolean,
  isGuess: Place["isGuess"],
  hasLines: boolean,
): string {
  if (!hasLines) return "No lines of this file are shown here.";
  if (isGuess) return "The same lines are here more than once, so this may be the wrong place.";
  if (view === "code" && !isNewest) return "These lines aren't in this commit.";
  const isRemoved = quote.lines.every((line) => line.new === null);
  const isFromOtherView = quote.view !== view;
  return !isNewest || (isRemoved && isFromOtherView) ? "These lines aren't in this view." : "The lines changed since.";
}
