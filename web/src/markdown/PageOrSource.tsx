/** Chooses between the page and the source of a Markdown file, or the picture and the source of an SVG. */

import { useSyncExternalStore } from "react";
import { ErrorBoundary } from "../shared/ErrorBoundary.tsx";
import { MarkdownPage } from "./MarkdownPage.tsx";
import type { PageProps } from "./MarkdownPage.tsx";
import { longestText } from "./parts.ts";

const choices = new Map<string, boolean>();
const listeners = new Set<() => void>();

/** Says if the file is Markdown, and not too long. */
export function canBePage(path: string, text: string | null | undefined): boolean {
  return /\.(md|markdown)$/i.test(path) && Boolean(text) && text!.length <= longestText;
}

/** What you chose for this file. Nothing when you didn't choose. */
export function useAsPage(key: string): boolean | undefined {
  return useSyncExternalStore(subscribe, () => choices.get(key));
}

/** Remembers the choice until you reload. */
export function chooseAsPage(key: string, asPage: boolean) {
  choices.set(key, asPage);
  listeners.forEach((listener) => listener());
}

type Props = { name?: "Page" | "Picture"; asPage: boolean; choose: (asPage: boolean) => void };

/** The two buttons. */
export function PageOrSource({ name = "Page", asPage, choose }: Props) {
  return (
    <div className="switch" role="group" aria-label="Show as">
      <button aria-pressed={asPage} onClick={() => choose(true)}>{name}</button>
      <button aria-pressed={!asPage} onClick={() => choose(false)}>Source</button>
    </div>
  );
}

/** The page of a file. When it breaks, you can still read the source. */
export function SafePage(props: PageProps) {
  return (
    <ErrorBoundary
      instead={(problem) => (
        <p className="file-note" role="alert">
          This file can't be shown as a page. Its comments are kept. Choose Source to read it. {problem}
        </p>
      )}
    >
      <MarkdownPage {...props} />
    </ErrorBoundary>
  );
}

/** Tells React when a choice changes. */
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
