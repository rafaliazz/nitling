/** Chooses between the page and the source of a Markdown file, or the picture and the source of an SVG. */

import { useEffect, useState, useSyncExternalStore } from "react";
import type { ComponentType } from "react";
import { ErrorBoundary } from "../shared/ErrorBoundary.tsx";
import type { PageProps } from "./MarkdownPage.tsx";

const longestPage = 512 * 1024;
const choices = new Map<string, boolean>();
const listeners = new Set<() => void>();
let Loaded: ComponentType<PageProps> | undefined;

/** Says if the file is Markdown, and not too long. */
export function canBePage(path: string, text: string | null | undefined): boolean {
  return /\.(md|markdown)$/i.test(path) && Boolean(text) && text!.length <= longestPage;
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

/** Loads the code for Markdown only when the first page is shown, so the rest starts faster. */
export async function loadPage() {
  Loaded = (await import("./MarkdownPage.tsx")).MarkdownPage;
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
export function LoadedPage(props: PageProps) {
  return (
    <ErrorBoundary
      instead={(problem) => (
        <p className="file-note" role="alert">
          This file can't be shown as a page. Its comments are kept. Choose Source to read it. {problem}
        </p>
      )}
    >
      <PageWhenLoaded {...props} />
    </ErrorBoundary>
  );
}

/** Waits for the code that draws the page. */
function PageWhenLoaded(props: PageProps) {
  const [problem, setProblem] = useState<Error>();
  const [, setIsLoaded] = useState(Loaded !== undefined);

  useEffect(() => {
    if (!Loaded) loadPage().then(() => setIsLoaded(true), setProblem);
  }, []);

  if (problem) throw problem;
  return Loaded ? <Loaded {...props} /> : <p className="page-message">Loading the page…</p>;
}

/** Tells React when a choice changes. */
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
