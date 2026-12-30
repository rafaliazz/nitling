/** The small round face of an agent session. */

import { lookOf, sleepingShape } from "./agentLooks.ts";

type Props = { of: string | undefined; size: number };

/** Without a session, the face sleeps. */
export function AgentPicture({ of, size }: Props) {
  const { color, shape } = of === undefined ? { color: "asleep", shape: sleepingShape } : lookOf(of);
  return (
    <svg className={`agent-picture ${color}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path className="body" d={shape} />
      {of === undefined ? (
        <path className="line" d="M7.2 13.3h3M13.8 13.3h3" />
      ) : (
        <>
          <ellipse cx="8.5" cy="11.8" rx="1.4" ry="1.8" />
          <ellipse cx="15.5" cy="11.8" rx="1.4" ry="1.8" />
          <path className="line" d="M10.2 15.3q1.8 1.7 3.6 0" />
        </>
      )}
    </svg>
  );
}
