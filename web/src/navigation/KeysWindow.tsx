/** The window with all keys. */

import { Dialog } from "../shared/Dialog.tsx";
import { keyList } from "./keys.ts";

/** The list comes from `keys.ts`. */
export function KeysWindow({ close }: { close: () => void }) {
  return (
    <Dialog title="Keys" close={close}>
      <header className="dialog-header">
        <h2>Keys</h2>
        <button onClick={close}>Close</button>
      </header>
      <dl className="keys">
        {keyList.map(([keys, action]) => (
          <div key={action}>
            <dt>{keys.map((key) => <kbd key={key}>{key}</kbd>)}</dt>
            <dd>{action}</dd>
          </div>
        ))}
      </dl>
      <p className="muted">Keys do nothing while you type. In Code, first go back to Changes for n, p, c, v and s.</p>
    </Dialog>
  );
}
