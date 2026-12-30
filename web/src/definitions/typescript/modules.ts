/** Follows imports and exports to files. */

import type { Node } from "web-tree-sitter";
import type { Project, SourceFile } from "../project.ts";
import { childOfType, childrenOf, folderOf, joinPath, ownFirst, withoutRepeats } from "../syntax.ts";
import type { Definition, Outside, Target, WholeFile } from "../syntax.ts";
import { bindingOf, findInScope } from "./bindings.ts";

const extensions = [".ts", ".tsx", ".d.ts", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json"];
const writtenInTypeScript: Record<string, string[]> = {
  ".js": [".ts", ".tsx"],
  ".jsx": [".tsx"],
  ".mjs": [".mts"],
  ".cjs": [".cts"],
};
const entryFields = ["types", "typings", "module", "main"];

export type ModuleTarget = WholeFile | Outside | undefined;

/** The file behind an import: a path, a short name in `tsconfig.json`, or a package. */
export async function findModule(project: Project, from: string, source: string): Promise<ModuleTarget> {
  const files = await project.files();
  if (source.startsWith(".")) {
    const path = findFile(files, joinPath(folderOf(from), source));
    return path ? { path } : undefined;
  }
  const aliased = await findByAlias(project, files, from, source);
  if (aliased) return { path: aliased };
  if (source.startsWith("#") || source.startsWith("/") || source.startsWith("@/")) return undefined;
  const name = source.split("/").slice(0, source.startsWith("@") ? 2 : 1).join("/");
  const inRepo = await findPackage(project, files, name);
  if (!inRepo) return { outside: name };
  const rest = source.slice(name.length + 1);
  const path = rest
    ? (findFile(files, joinPath(inRepo.folder, rest)) ?? findFile(files, joinPath(inRepo.folder, `src/${rest}`)))
    : inRepo.entry;
  return path ? { path } : undefined;
}

/** Tries the usual endings. An import of `a.js` can also mean the file `a.ts`. */
function findFile(files: Set<string>, path: string | undefined): string | undefined {
  if (path === undefined) return undefined;
  if (files.has(path)) return path;
  const extension = /\.[cm]?jsx?$/.exec(path)?.[0] ?? "";
  const stem = path.slice(0, path.length - extension.length);
  const folder = path === "" ? "" : `${path}/`;
  return [
    ...(writtenInTypeScript[extension] ?? []).map((other) => stem + other),
    ...extensions.map((other) => path + other),
    ...extensions.map((other) => `${folder}index${other}`),
  ].find((option) => files.has(option));
}

/** Follows `paths` and `baseUrl` in the closest `tsconfig.json`. */
async function findByAlias(project: Project, files: Set<string>, from: string, source: string) {
  for (const folder of foldersAbove(from)) {
    const config = await readJson(project, joinPath(folder, "tsconfig.json")!);
    const options = config?.compilerOptions as { baseUrl?: unknown; paths?: object } | undefined;
    const baseUrl = typeof options?.baseUrl === "string" ? options.baseUrl : "";
    if (!options?.paths && !baseUrl) continue;
    const base = joinPath(folder, baseUrl);
    if (base === undefined) return undefined;
    for (const [pattern, places] of Object.entries(options?.paths ?? {})) {
      const [start, end = ""] = pattern.split("*");
      const fits = pattern.includes("*")
        ? source.startsWith(start) && source.endsWith(end) && source.length >= start.length + end.length
        : source === pattern;
      if (!fits) continue;
      const middle = source.slice(start.length, source.length - end.length);
      for (const place of [places].flat()) {
        if (typeof place !== "string") continue;
        const path = findFile(files, joinPath(base, place.replace("*", () => middle)));
        if (path) return path;
      }
    }
    return baseUrl ? findFile(files, joinPath(base, source)) : undefined;
  }
  return undefined;
}

/** A package in this same repo. */
async function findPackage(project: Project, files: Set<string>, name: string) {
  const manifests = [...files].filter((path) => /(^|\/)package\.json$/.test(path)).slice(0, 100);
  await project.readTexts(manifests);
  for (const path of manifests) {
    const manifest = await readJson(project, path);
    if (manifest?.name !== name) continue;
    const folder = folderOf(path);
    const places = [...entryFields.map((field) => manifest[field]), "src/index", "index"];
    const entry = places
      .filter((place) => typeof place === "string")
      .map((place) => findFile(files, joinPath(folder, place)))
      .find((found) => found !== undefined);
    return { folder, entry };
  }
  return undefined;
}

/** Reads JSON that can have comments and extra commas, like `tsconfig.json`. */
async function readJson(project: Project, path: string): Promise<Record<string, unknown> | undefined> {
  const text = await project.readText(path);
  if (!text) return undefined;
  const withoutComments = text.replace(/("(?:\\.|[^"\\\n])*"?)|\/\/.*|\/\*[^]*?(?:\*\/|$)/g, "$1");
  try {
    return JSON.parse(withoutComments.replace(/,(\s*[}\]])/g, "$1"));
  } catch {
    return undefined;
  }
}

/** The folder of a file, and all folders around it. */
function foldersAbove(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  return [...parts.map((_, index) => parts.slice(0, parts.length - index).join("/")), ""];
}

/** The path in an import or export. */
export function sourceOf(statement: Node | null | undefined): string | undefined {
  const source = statement?.childForFieldName("source");
  return source ? (childOfType(source, "string_fragment")?.text ?? "") : undefined;
}

/** Finds what a file exports under this name, also when it passes it on from another file. */
export async function findExport(
  project: Project,
  target: ModuleTarget,
  name: string,
  wantsType: boolean,
  visited = new Set<string>(),
): Promise<Target[]> {
  if (!target) return [];
  if ("outside" in target) return [target];
  const key = `${target.path} ${name}`;
  const file = await project.open(target.path);
  if (!file || visited.has(key)) return [];
  visited.add(key);

  const passedOn: ModuleTarget[] = [];
  for (const statement of childrenOf(file.root)) {
    if (statement.type !== "export_statement") continue;
    const source = sourceOf(statement);
    const from = source === undefined ? undefined : await findModule(project, file.path, source);
    const clause = childOfType(statement, "export_clause");
    for (const specifier of childrenOf(clause)) {
      const original = specifier.childForFieldName("name");
      if (!original || (specifier.childForFieldName("alias") ?? original).text !== name) continue;
      if (source !== undefined) return findExport(project, from, original.text, wantsType, visited);
      return followAll(project, findInScope(file, original.text, original, wantsType), wantsType, visited);
    }
    const namespace = childOfType(statement, "namespace_export");
    if (namespace && childOfType(namespace, "identifier")?.text === name) return from ? [from] : [];
    if (source !== undefined && !clause && !namespace) passedOn.push(from);
    if (name === "default" && statement.children.some((child) => child?.type === "default")) {
      return findDefault(project, file, statement, wantsType, visited);
    }
  }

  const own = name === "default" ? [] : findInScope(file, name, file.root, wantsType).filter(isExported);
  if (own.length > 0) return own;
  const found: Target[] = [];
  for (const from of passedOn) found.push(...(await findExport(project, from, name, wantsType, visited)));
  return ownFirst(found);
}

/** Says if a definition is exported. In a `.d.ts` file everything is. */
function isExported({ node, file }: Definition): boolean {
  if (file.path.endsWith(".d.ts")) return true;
  let top: Node | null = node;
  while (top?.parent && top.parent.type !== "program") top = top.parent;
  return top?.type === "export_statement";
}

/** What `export default` stands for. */
async function findDefault(
  project: Project,
  file: SourceFile,
  statement: Node,
  wantsType: boolean,
  visited: Set<string>,
): Promise<Target[]> {
  const value = statement.childForFieldName("value") ?? statement.childForFieldName("declaration");
  if (value?.type === "identifier") {
    return followAll(project, findInScope(file, value.text, value, wantsType), wantsType, visited);
  }
  const node = value?.childForFieldName("name") ?? statement.children.find((child) => child?.type === "default");
  return node ? [{ file, node, kind: bindingOf(node)?.kind ?? "variable" }] : [];
}

/** Follows all of these to where they are really made. */
async function followAll(project: Project, found: Definition[], wantsType: boolean, visited: Set<string>) {
  const targets: Target[] = [];
  for (const one of found) targets.push(...(await followImport(project, one, wantsType, visited)));
  return withoutRepeats(targets);
}

/** Goes on to where an imported name is really made. */
export async function followImport(
  project: Project,
  found: Definition,
  wantsType: boolean,
  visited = new Set<string>(),
): Promise<Target[]> {
  const imported = readImport(found.node);
  if (!imported) return [found];
  const target = await findModule(project, found.file.path, imported.source);
  if (imported.name === undefined) return target ? [target] : [];
  return findExport(project, target, imported.name, wantsType, visited);
}

/** What an import brings in. Without a name it is the whole module. */
export function readImport(node: Node): { source: string; name: string | undefined } | undefined {
  let statement: Node | null = node.parent;
  while (statement && /^(import_(specifier|clause)|named_imports|namespace_import)$/.test(statement.type)) {
    statement = statement.parent;
  }
  const source = statement?.type === "import_statement" ? sourceOf(statement) : undefined;
  if (source === undefined) return undefined;
  if (node.parent!.type === "namespace_import") return { source, name: undefined };
  if (node.parent!.type === "import_clause") return { source, name: "default" };
  return { source, name: node.parent!.childForFieldName("name")?.text ?? "" };
}
