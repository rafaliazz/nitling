/** The bar at the top, with the title, the tabs, "Looks good", "Send all", and copying when nobody listens. */

import type { Branch } from "../shared/api.ts";
import { ago } from "../conversation/conversation.ts";
import { shortRef } from "../branches/ref.ts";

type Props = {
  branch: Branch;
  base: string;
  inCode: boolean;
  codeAddress: string;
  hasNewCommits: boolean;
  refresh: () => void;
  looksGoodAt: number | undefined;
  isPart: boolean;
  showsOlderCommit: boolean;
  canSayLooksGood: boolean;
  sayLooksGood: () => void;
  readyCount: number;
  sendAll: () => void;
  copyCount: number;
  copyAsText: () => void;
  problem: string;
  hideProblem: () => void;
};

/** Problems with sending show up here, so you see them wherever you are on the page. */
export function TopBar(props: Props) {
  const { branch, base, inCode, codeAddress, looksGoodAt, readyCount, problem } = props;
  return (
    <header className="top-bar">
      <div className="bar-title">
        <h1 title={branch.title}>{branch.title}</h1>
        {props.hasNewCommits ? (
          <p>
            <strong>New commits</strong>{" "}
            <button className="link" onClick={props.refresh}>Refresh</button>
          </p>
        ) : (
          branch.name && (
            <p className="muted" title={`${branch.name} compared with ${base}`}>
              compared with {shortRef(base)}
            </p>
          )
        )}
      </div>
      <nav className="tabs" aria-label="Views">
        <a href={`#${branch.id}`} aria-current={inCode ? undefined : "page"}>Changes</a>
        <a href={codeAddress} aria-current={inCode ? "page" : undefined}>Code</a>
      </nav>
      <button
        className="looks-good"
        title={explainLooksGood(props)}
        disabled={!props.canSayLooksGood}
        onClick={props.sayLooksGood}
      >
        {looksGoodAt !== undefined && "✓\u00a0"}Looks good
      </button>
      {props.copyCount > 0 && (
        <button
          className="quiet copy"
          title="Copies the comments that no agent has received yet, to paste in any chat. It sends nothing."
          onClick={props.copyAsText}
        >
          <span className="copy-words">
            <span>Copy</span> <span>as text</span>
          </span>
        </button>
      )}
      <button
        className="send"
        title="Sends all comments you added on this branch. What you are still writing stays here."
        onClick={props.sendAll}
        disabled={readyCount === 0}
      >
        Send all{readyCount > 0 && <span className="count">{readyCount}</span>}
      </button>
      {problem && (
        <div className="bar-problem">
          <p className="problem" role="alert">{problem}</p>
          <button className="quiet" onClick={props.hideProblem}>Close</button>
        </div>
      )}
    </header>
  );
}

/** The tooltip of "Looks good". It says why the button is off, or what it does. */
function explainLooksGood({ looksGoodAt, isPart, showsOlderCommit }: Props): string {
  if (looksGoodAt !== undefined) return `Sent ${ago(looksGoodAt)}. This isn't approval to push.`;
  if (isPart) {
    return "This is only a part. Look at everything, or at everything since your last review, to say it looks good.";
  }
  if (showsOlderCommit) {
    return "You're looking at an older commit, so go to the newest one to say it looks good.";
  }
  return "Tells the agent the code is fine. This isn't approval to push.";
}
