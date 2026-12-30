/** Small helpers for parsed code, for all languages. */

import type { Node } from "web-tree-sitter";
import type { SourceFile } from "./project.ts";

export type Kind =
  | "function"
  | "method"
  | "class"
  | "type"
  | "variable"
  | "parameter"
  | "property"
  | "key"
  | "variant"
  | "module"
  | "macro"
  | "import";

export type Definition = { file: SourceFile; node: Node; kind: Kind };
export type Outside = { outside: string };
export type WholeFile = { path: string };
export type Target = Definition | WholeFile | Outside;

export type Binding = { kind: Kind; scope?: Node };

/** Says if it is made outside of the repo. */
export function isOutside(target: Target): target is Outside {
  return "outside" in target;
}

/** Says if it is a place in a file, and not a whole file or something outside. */
export function isDefinition(target: Target): target is Definition {
  return "node" in target;
}

/** The closest parent of one of these types. */
export function parentOfType(node: Node | null, ...types: string[]): Node | undefined {
  let current = node?.parent;
  while (current && !types.includes(current.type)) current = current.parent;
  return current ?? undefined;
}

/** Says if a piece of code is in another one. */
export function isInside(node: Node, outer: Node): boolean {
  return node.startIndex >= outer.startIndex && node.endIndex <= outer.endIndex;
}

/** The parser gives a new object each time, so nodes are compared by their id. */
export function isSameNode(a: Node | null | undefined, b: Node | null | undefined): boolean {
  return Boolean(a && b && a.id === b.id);
}

/** The children, without signs like commas and braces. */
export function childrenOf(node: Node | null | undefined): Node[] {
  return node ? node.namedChildren.filter((child) => child !== null) : [];
}

/** The first child of one of these types. */
export function childOfType(node: Node | null | undefined, ...types: string[]): Node | undefined {
  return childrenOf(node).find(({ type }) => types.includes(type));
}

/** Every place only once. */
export function withoutRepeats(targets: Target[]): Target[] {
  const seen = new Set<string>();
  return targets.filter((target) => {
    const key = keyOf(target);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Places in the repo, or the ones outside when there are no others. */
export function ownFirst(targets: Target[]): Target[] {
  const inRepo = targets.filter((target) => !isOutside(target));
  return withoutRepeats(inRepo.length > 0 ? inRepo : targets);
}

/** One of these types. The unknown ones are left out. */
export function anyOf<Type>(types: (Type | undefined)[]): Type | { is: "any of"; types: Type[] } | undefined {
  const known = types.filter((type) => type !== undefined);
  return known.length > 1 ? { is: "any of", types: known } : known[0];
}

/** Like `anyOf`, but unknown when one of them is unknown. */
export function allOrNothing<Type>(types: (Type | undefined)[]) {
  return types.includes(undefined) && types.length > 1 ? undefined : anyOf(types);
}

/** A text that is different for every place. */
export function keyOf(target: Target): string {
  if (isOutside(target)) return target.outside;
  return isDefinition(target) ? `${target.file.path}:${target.node.startIndex}` : target.path;
}

/** Follows a path like `../a` from a folder. Nothing when it leaves the repo. */
export function joinPath(folder: string, relative: string): string | undefined {
  const parts = folder ? folder.split("/") : [];
  for (const part of relative.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.pop() === undefined) return undefined;
  }
  return parts.join("/");
}

/** The folder of a file. */
export function folderOf(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf("/")));
}
