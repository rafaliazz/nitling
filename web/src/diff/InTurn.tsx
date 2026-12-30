/** Holds the place of a file until it is drawn. */

import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { findCard } from "../navigation/jump.ts";
import { drawLater } from "./drawing.ts";
import { FilePath } from "./FileCard.tsx";
import { isOnScreen, whenNear } from "./SideBySide.tsx";

type Props = {
  path: string;
  isFirst: boolean;
  hidesWhitespace: boolean;
  hasComments: boolean;
  children: ReactNode;
};

/**
 * Shows only the name of the file, and draws the rest when it is its turn.
 * When whitespace gets hidden or shown, the files you see change at once, and the others when you come near them.
 * Until then such a file stays as it was, so one with comments changes at once too: a new answer must show up.
 */
export function InTurn({ path, isFirst, hidesWhitespace, hasComments, children }: Props) {
  const [drawn, setDrawn] = useState(isFirst ? hidesWhitespace : undefined);
  const latest = useRef<ReactNode>(undefined);
  const isWaiting = drawn !== hidesWhitespace;
  if (!isWaiting) latest.current = children;

  useLayoutEffect(() => {
    if (!isWaiting) return;
    const card = findCard(path)!;
    const draw = () => setDrawn(hidesWhitespace);
    if (drawn !== undefined && (hasComments || isOnScreen(card))) return draw();
    const stopWaiting = drawn === undefined ? undefined : whenNear(card, draw);
    const leaveRow = drawLater(path, card, draw, drawn !== undefined);
    card.ariaBusy = "true";
    return () => {
      stopWaiting?.();
      leaveRow();
      card.ariaBusy = null;
    };
  }, [isWaiting, hidesWhitespace, hasComments, path]);

  if (drawn !== undefined) return latest.current;
  return (
    <section className="file-card" data-path={path} aria-label={path}>
      <div className="file-header">
        <h2><FilePath path={path} /></h2>
      </div>
    </section>
  );
}
