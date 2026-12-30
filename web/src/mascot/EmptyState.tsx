/** What the page shows when there is nothing to see. */

import type { ReactNode } from "react";
import type { Mood } from "./mood.ts";
import { Mascot } from "./Mascot.tsx";

type Props = { mood: Mood; title: string; joke?: string; children?: ReactNode };

/** The two creatures with a title, and what you can do now. */
export function EmptyState({ mood, title, joke, children }: Props) {
  return (
    <div className="empty-state" role="status">
      <div className="empty-mascot"><Mascot mood={mood} /></div>
      <div className="empty-card">
        <strong>{title}</strong>
        {joke && <p className="muted">{joke}</p>}
        {children}
      </div>
    </div>
  );
}
