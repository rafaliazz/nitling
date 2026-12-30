/** Keeps a hidden part of the page as it is. */

import { memo } from "react";
import type { ReactNode } from "react";

type Props = { away: boolean; children: ReactNode };

/** Doesn't draw its content again while it is away, so nothing in it moves. */
export const StillWhile = memo(
  ({ children }: Props) => children,
  (_before, after) => after.away,
);
