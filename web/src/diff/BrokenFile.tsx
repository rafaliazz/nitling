/** Stands in for a file that can't be shown. */

import { FilePath } from "./FileCard.tsx";

type Props = { path: string; problem: string; tryAgain: () => void };

/** Only this file is broken. The rest of the page still works. */
export function BrokenFile({ path, problem, tryAgain }: Props) {
  return (
    <section className="file-card" data-path={path} aria-label={path}>
      <div className="file-header">
        <h2><FilePath path={path} /></h2>
        <button className="quiet" onClick={tryAgain}>Try again</button>
      </div>
      <p className="file-note" role="alert">This file can't be shown. Its comments are kept. {problem}</p>
    </section>
  );
}
