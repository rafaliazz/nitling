/** Puts the branches together by repo, and finds the sessions that listen to them. */

import type { Branch } from "../shared/api.ts";

export type Session = {
  key: string;
  name: string;
  detail: string;
  since: number | null;
  branches: Branch[];
};

export type Repo = {
  folder: string;
  name: string;
  where: string;
  stacks: Branch[][];
  sessions: Session[];
};

/** The repos by name. Branches whose repo isn't known come last. */
export function groupByRepo(stacks: Branch[][]): Repo[] {
  const byFolder = Map.groupBy(stacks, ([lowest]) => lowest.repoFolder);
  const folders = [...byFolder.keys()];
  return [...byFolder]
    .map(([folder, stacks]) => ({
      folder,
      name: stacks[0][0].repo || "Other branches",
      where: whereItIs(folder, folders),
      stacks,
      sessions: findSessions(stacks.flat()),
    }))
    .sort((a, b) =>
      Number(!a.folder) - Number(!b.folder) || a.name.localeCompare(b.name) || a.folder.localeCompare(b.folder),
    );
}

/** The sessions that listen now. One session can listen to more branches. */
export function findSessions(branches: Branch[]): Session[] {
  const listenedTo = branches.filter(({ listening }) => listening);
  const byKey = Map.groupBy(listenedTo, keyOf);
  return [...byKey]
    .map(([key, branches]) => {
      const listeners = branches.toSorted((a, b) => startOf(a) - startOf(b)).map(({ listener }) => listener);
      const named = listeners.findLast((listener) => listener?.name) ?? listeners[0];
      return { key, ...describe(named), since: listeners[0]?.since ?? null, branches };
    })
    .sort((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity) || a.key.localeCompare(b.key));
}

/** The name of a session, or its agent and folder when it has no name. */
export function describe(listener: Branch["listener"]): { name: string; detail: string } {
  if (!listener) return { name: "A session without a name", detail: "" };
  const { name, agent, folder } = listener;
  const usual = `${agent || "An agent"}${folder && ` in ${folder}`}`;
  return name ? { name, detail: agent || folder ? usual : "" } : { name: usual, detail: "" };
}

/** What tells two sessions apart. One without a key counts for its branch only. */
export function keyOf({ id, listener }: Branch): string {
  return listener?.key ?? `nameless ${id}`;
}

/** When a session started to listen. */
function startOf({ listener }: Branch): number {
  return listener?.since ?? 0;
}

/** The folders above, but only when two repos have the same name. */
function whereItIs(folder: string, folders: string[]): string {
  const [name, ...parents] = partsOf(folder);
  const namesakes = folders
    .filter((other) => other !== folder)
    .map(partsOf)
    .filter(([otherName]) => otherName === name)
    .map(([, ...others]) => others);
  if (namesakes.length === 0) return "";
  const nearest = (parts: string[], count: number) => parts.slice(0, count).reverse().join("/");
  const count = parents.findIndex((_, index) =>
    namesakes.every((others) => nearest(others, index + 1) !== nearest(parents, index + 1)),
  );
  return nearest(parents, count < 0 ? parents.length : count + 1);
}

/** The parts of a path, with the last one first. Windows and Unix paths both work. */
function partsOf(folder: string): string[] {
  return folder.split(/[\\/]/).filter(Boolean).reverse();
}
