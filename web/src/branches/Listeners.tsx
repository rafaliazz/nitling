/** The face in the corner of a repo, that opens a list of who is listening. */

import { useId } from "react";
import { lasted } from "../conversation/conversation.ts";
import { AgentPicture } from "./AgentPicture.tsx";
import type { Repo, Session } from "./repos.ts";

/** The button and its list for one repo. */
export function Listeners({ repo }: { repo: Repo }) {
  const id = useId();
  const { sessions } = repo;
  const count = sessions.length;
  const words = count === 0 ? "Nobody is listening" : `${count} ${count === 1 ? "session" : "sessions"} listening`;
  const where = repo.where ? `${repo.name} in ${repo.where}` : repo.name;

  return (
    <div className="listeners">
      <button className="listeners-button" popoverTarget={id} title={words} aria-label={`${words}, ${where}`}>
        <AgentPicture of={sessions[0]?.key} size={16} />
        {count > 0 && <span className="listeners-count">{count}</span>}
      </button>
      <div id={id} className="popover-box listeners-box" popover="auto" role="group" aria-label={`Who listens in ${where}`}>
        <strong>{words}</strong>
        {count === 0 ? (
          <p className="muted">Your comments wait until an agent asks for them.</p>
        ) : (
          <ul>{sessions.map((session) => <SessionLine key={session.key} session={session} />)}</ul>
        )}
      </div>
    </div>
  );
}

/** One session: its name, the branches it listens to, and since when. */
function SessionLine({ session }: { session: Session }) {
  const { key, name, detail, since, branches } = session;
  return (
    <li>
      <AgentPicture of={key} size={28} />
      <div>
        <strong>{name}</strong>
        {detail && <p className="muted">{detail}</p>}
        <ul aria-label="Listens to">
          {branches.map(({ id, title }) => <li key={id} title={title}>{title}</li>)}
        </ul>
        {since !== null && <p className="muted">Since {clock(since)}, {lasted(since) || "just now"}</p>}
      </div>
    </li>
  );
}

/** Only the hours and minutes of a time. */
function clock(time: number): string {
  return new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
