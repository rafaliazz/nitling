/** The folders and files of the repo, in Code. */

import { useEffect, useMemo, useRef, useState } from "react";
import { codeAddress } from "../navigation/place.ts";

type Props = {
  branch: string;
  files: string[];
  changed: Map<string, string>;
  chosen: string;
  hidden: boolean;
};

type Folder = { path: string; folders: Map<string, Folder>; files: string[] };

/** Opens the folders around the chosen file, and marks what the diff changed. */
export function FileTree({ branch, files, changed, chosen, hidden }: Props) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const tree = useRef<HTMLElement>(null);
  const root = useMemo(() => buildTree(files), [files]);
  const foldersWithChanges = useMemo(() => new Set([...changed.keys()].flatMap(foldersOf)), [changed]);

  useEffect(() => {
    if (chosen) setOpen((before) => new Set([...before, ...foldersOf(chosen)]));
  }, [chosen]);

  useEffect(() => {
    tree.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
  }, [chosen, files, hidden]);

  /** Opens or closes a folder. */
  function toggle(path: string) {
    const next = new Set(open);
    if (!next.delete(path)) next.add(path);
    setOpen(next);
  }

  /** Draws a folder, and the open ones in it. */
  function showFolder({ folders, files }: Folder) {
    return (
      <ul>
        {[...folders].map(([name, folder]) => (
          <li key={folder.path}>
            <button aria-expanded={open.has(folder.path)} onClick={() => toggle(folder.path)}>
              <span className="tree-name">{name}</span>
              {foldersWithChanges.has(folder.path) && (
                <span className="tree-mark" title="Has changes">
                  ● <span className="visually-hidden">has changes</span>
                </span>
              )}
            </button>
            {open.has(folder.path) && showFolder(folder)}
          </li>
        ))}
        {files.map((path) => (
          <li key={path}>
            <a
              href={codeAddress(branch, path)}
              title={path}
              aria-current={path === chosen ? "page" : undefined}
            >
              <span className="tree-name">{path.slice(path.lastIndexOf("/") + 1)}</span>
              {changed.has(path) && <span className="tree-mark">{changed.get(path)}</span>}
            </a>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <nav ref={tree} className="file-tree" aria-label="Files" hidden={hidden}>
      {showFolder(root)}
    </nav>
  );
}

/** Makes folders from a list of paths. */
function buildTree(files: string[]): Folder {
  const root: Folder = { path: "", folders: new Map(), files: [] };
  for (const file of files) {
    let folder = root;
    for (const path of foldersOf(file)) {
      const name = path.slice(path.lastIndexOf("/") + 1);
      if (!folder.folders.has(name)) folder.folders.set(name, { path, folders: new Map(), files: [] });
      folder = folder.folders.get(name)!;
    }
    folder.files.push(file);
  }
  return root;
}

/** The path of every folder around a file. */
function foldersOf(file: string): string[] {
  const names = file.split("/").slice(0, -1);
  return names.map((_, index) => names.slice(0, index + 1).join("/"));
}
