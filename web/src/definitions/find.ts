/** Finds where a name is made. Start here: the folders below have the rules of each language. */

import type { Node } from "web-tree-sitter";
import { languageFor } from "./language.ts";
import { closestFirst, findNames, folderDistance } from "./project.ts";
import type { Project, SourceFile } from "./project.ts";
import { isDefinition, isInside, isOutside, keyOf } from "./syntax.ts";
import type { Definition, Kind, Target } from "./syntax.ts";

export type Place = { path: string; line: number; column: number; text: string; kind: Kind | "file" | "use" | "text" };

export type Answer =
  | { found: "one"; place: Place }
  | { found: "some"; places: Place[]; cutOff: boolean }
  | { found: "uses"; places: Place[]; cutOff: boolean }
  | { found: "outside"; from: string }
  | { found: "nothing" };

const mostFiles = 200;
const mostPlaces = 100;
const longestSearch = 1500;

/**
 * One place when it is sure, a list when it isn't.
 * On the definition itself, it gives the places where the name is used.
 */
export async function findDefinition(project: Project, path: string, line: number, column: number): Promise<Answer> {
  await project.readAhead(path);
  const file = await project.open(path);
  const node = file && nameAt(file, line, column);
  if (!file || !node) return { found: "nothing" };
  const language = languageFor(file);
  const targets = await language.resolve(project, file, node);
  const isItself = targets.some((target) => isDefinition(target) && isSamePlace(target, file, node));
  const binding = language.bindingOf(node);
  if (isItself || (targets.length === 0 && binding && binding.kind !== "import")) return findUses(project, file, node);

  if (targets.length === 1) {
    const [target] = targets;
    if (isOutside(target)) return { found: "outside", from: target.outside };
    return { found: "one", place: placeOf(target) };
  }
  const inRepo = targets.filter((target) => !isOutside(target));
  if (inRepo.length > 0) return { found: "some", places: inRepo.map(placeOf), cutOff: false };
  if (!language.isName(node)) return { found: "nothing" };
  return findCandidates(project, file, node);
}

/** The name at this place in the file, or the path in an import. */
export function nameAt(file: SourceFile, line: number, column: number): Node | undefined {
  const point = { row: line - 1, column };
  const node = file.root.descendantForPosition(point, { row: line - 1, column: column + 1 });
  if (!node || node.childCount > 0) return undefined;
  return languageFor(file).isName(node) || node.type === "string_fragment" ? node : undefined;
}

/** Every definition with this name, with the best guess first. For when the rules don't tell. */
async function findCandidates(project: Project, file: SourceFile, node: Node): Promise<Answer> {
  const wanted = languageFor(file).wantedKinds(node);
  const { files, cutOff } = await openFilesWith(project, file, node.text);
  const found = files.flatMap((other) =>
    findNames(other, node.text).flatMap((name) => {
      const binding = languageFor(other).bindingOf(name);
      return binding && binding.kind !== "import" ? [{ file: other, node: name, ...binding }] : [];
    }),
  );
  const reachable = found.filter(({ file: other, kind, scope }) => {
    return other.path === file.path || !scope?.parent || !isLocal(kind) || (kind === "parameter" && wanted.includes(kind));
  });
  /** A lower number is a better guess: the right kind first, and then the closest file. */
  const score = (one: Definition) => {
    const fit = wanted.indexOf(one.kind);
    return (fit < 0 ? 50 : fit * 5) + folderDistance(one.file.path, file.path) + (one.file.path === file.path ? 0 : 1);
  };
  const fitting = reachable.filter(({ kind }) => wanted.includes(kind));
  const best = (fitting.length > 0 ? fitting : reachable).sort((a, b) => score(a) - score(b));
  const isInMacro = files.some((other) => findNames(other, node.text).some((name) => name.parent?.type === "token_tree"));
  const isMember = !isInMacro && (wanted[0] === "property" || wanted[0] === "method");
  if (best.length === 0) return isMember && !cutOff ? { found: "outside", from: "" } : { found: "nothing" };
  const places = best.slice(0, mostPlaces).map(placeOf);
  return { found: "some", places, cutOff: cutOff || best.length > mostPlaces };
}

/** Says if a name can only be used in its own part of the code. */
function isLocal(kind: Kind): boolean {
  return kind === "parameter" || kind === "variable";
}

/** Every place that uses this name, except where it surely means something else. */
async function findUses(project: Project, file: SourceFile, node: Node): Promise<Answer> {
  const scope = languageFor(file).bindingOf(node)?.scope;
  const isPrivate = scope?.parent !== null && scope !== undefined;
  const { files, cutOff } = isPrivate ? { files: [file], cutOff: false } : await openFilesWith(project, file, node.text);
  const own = keyOf({ file, node, kind: "variable" });
  const places: Place[] = [];
  const deadline = performance.now() + longestSearch;
  for (const other of files) {
    const language = languageFor(other);
    for (const name of findNames(other, node.text)) {
      if (!language.isName(name) || isSamePlace({ file: other, node: name }, file, node)) continue;
      if (isPrivate && !isInside(name, scope)) continue;
      if (performance.now() > deadline) return { found: "uses", places, cutOff: true };
      const targets = await language.resolve(project, other, name);
      const isElsewhere = targets.length > 0 && !targets.some((target) => keyOf(target) === own);
      const isOtherDefinition = targets.length === 0 && language.bindingOf(name);
      if (isElsewhere || isOtherDefinition) continue;
      if (places.length === mostPlaces) return { found: "uses", places, cutOff: true };
      places.push({ ...placeOf({ file: other, node: name, kind: "variable" }), kind: "use" });
    }
  }
  return { found: "uses", places, cutOff };
}

/**
 * Opens the files with this word, the closest ones first.
 * It stops after a moment, because hundreds of large files take too long.
 */
async function openFilesWith(project: Project, file: SourceFile, word: string) {
  const paths = await project.findWord(word, file.path);
  const closest = closestFirst(paths, file.path).slice(0, mostFiles);
  await project.readTexts(closest);
  const files: SourceFile[] = [];
  const deadline = performance.now() + longestSearch;
  for (const path of closest) {
    if (performance.now() > deadline) break;
    const other = await project.open(path);
    if (other) files.push(other);
  }
  return { files, cutOff: paths.length > files.length };
}

/** Says if this is the name that you clicked. */
function isSamePlace(one: { file: SourceFile; node: Node }, file: SourceFile, node: Node): boolean {
  return one.file.path === file.path && one.node.startIndex === node.startIndex;
}

/** What the list shows about a definition. */
function placeOf(target: Target): Place {
  if (!isDefinition(target)) return { path: "path" in target ? target.path : "", line: 1, column: 0, text: "", kind: "file" };
  const { file, node, kind } = target;
  const { row, column } = node.startPosition;
  const start = file.text.lastIndexOf("\n", node.startIndex - 1) + 1;
  const end = file.text.indexOf("\n", node.startIndex);
  const text = file.text.slice(start, end < 0 ? undefined : end).trim().slice(0, 300);
  return { path: file.path, line: row + 1, column, text, kind };
}
