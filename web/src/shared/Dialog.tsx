/** A window on top of the page. */

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

type Props = { title: string; close: () => void; children: ReactNode };

/** Closes with Escape, or with a click next to it. */
export function Dialog({ title, close, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onClose={close}
      onClick={(event) => event.target === event.currentTarget && close()}
    >
      <div className="dialog-content">{children}</div>
    </dialog>
  );
}
