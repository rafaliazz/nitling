/** The window to go to a branch or a file by typing a part of its name. */

import { useEffect, useId, useState } from "react";
import type { KeyboardEvent } from "react";
import type { Branch, ChangedFile } from "../shared/api.ts";
import { findNames } from "../code/CodeSearch.tsx";
import { Dialog } from "../shared/Dialog.tsx";
import { FilePath } from "../diff/FileCard.tsx";
import { goTo } from "./place.ts";

type Props = {
  branches: Branch[];
  files: ChangedFile[];
  openFile: (file: ChangedFile) => void;
  close: () => void;
};

/** Shows the branches first and then the files. */
export function GoToWindow({ branches, files, openFile, close }: Props) {
  const listId = useId();
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const foundBranches = branches.filter(({ title, name, repo }) =>
    words.every((word) => `${title} ${name} ${repo}`.toLowerCase().includes(word)),
  );
  const paths = files.map(({ path }) => path);
  const foundPaths = words.length > 0 ? findNames(paths, text) : paths;
  const count = foundBranches.length + foundPaths.length;

  useEffect(() => {
    document.getElementById(`${listId}${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  /** Goes to the branch or file at this place in the list. */
  function choose(index: number) {
    if (index >= count) return;
    close();
    const branch = foundBranches[index];
    if (branch) return goTo(`#${branch.id}`);
    const path = foundPaths[index - foundBranches.length];
    openFile(files.find((file) => file.path === path)!);
  }

  /** The arrow keys move through the list, while the cursor stays in the text box. */
  function pressKey(event: KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) setActive(Math.max(0, Math.min(count - 1, active + step)));
    else if (event.key === "Enter") choose(active);
    else return;
    event.preventDefault();
  }

  const option = (index: number) => ({
    id: `${listId}${index}`,
    role: "option",
    "aria-selected": index === active,
    onClick: () => choose(index),
  });

  return (
    <Dialog title="Go to a branch or file" close={close}>
      <input
        autoFocus
        role="combobox"
        aria-label="Go to a branch or file"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={count > 0 ? `${listId}${active}` : undefined}
        placeholder="Go to a branch or file"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setActive(0);
        }}
        onKeyDown={pressKey}
      />
      <div id={listId} className="go-to-list" role="listbox" aria-label="Branches and files">
        {foundBranches.map(({ id, title, name }, index) => (
          <div key={id} {...option(index)}>
            <strong>{title}</strong> <span className="muted">{name}</span>
          </div>
        ))}
        {foundPaths.map((path, index) => (
          <div key={path} className="found-file" {...option(foundBranches.length + index)}>
            <FilePath path={path} />
          </div>
        ))}
      </div>
      {count === 0 && (
        <p className="nothing-found" role="status">
          Nothing found. <span className="muted">Not even under the couch.</span>
        </p>
      )}
    </Dialog>
  );
}
