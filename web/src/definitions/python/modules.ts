/** Follows Python imports to files. */

import type { Node } from "web-tree-sitter";
import type { Project } from "../project.ts";
import { childOfType, childrenOf, folderOf, isDefinition, isSameNode, ownFirst, parentOfType, withoutRepeats } from "../syntax.ts";
import type { Definition, Outside, Target } from "../syntax.ts";
import { bindingsIn, lastValue } from "./bindings.ts";
import { isStandard, nameOfPackage } from "./library.ts";

export type Module = { folder: string; path?: string };
export type ModuleTarget = Module | Outside | undefined;

/**
 * The file of a module. With dots in front it starts at the folder of the file itself.
 * Otherwise it looks in the folders above, and then in the whole repo if there is only one match.
 */
export async function findModule(project: Project, from: string, name: string): Promise<ModuleTarget> {
  const files = await project.files();
  const [, dots, rest] = /^(\.*)(.*)$/.exec(name.replace(/\s/g, ""))!;
  const parts = rest ? rest.split(".") : [];
  if (dots) {
    let folder = folderOf(from);
    for (let step = 1; step < dots.length; step += 1) folder = folderOf(folder);
    return moduleAt(files, folder, parts);
  }

  const isPackage = (folder: string) => files.has(join(folder, "__init__.py"));
  for (let folder = folderOf(from); ; folder = folderOf(folder)) {
    if (!isPackage(folder)) {
      const found = moduleAt(files, folder, parts) ?? moduleAt(files, join(folder, "src"), parts);
      if (found) return found;
      if (moduleAt(files, folder, parts.slice(0, 1))?.path) return undefined;
    }
    if (folder === "") break;
  }
  if (isStandard(rest)) return { outside: nameOfPackage(rest) };
  const ending = new RegExp(`(^|/)${parts.map(escape).join("/")}(\\.pyi?|/__init__\\.pyi?)$`);
  const roots = [...files]
    .filter((path) => ending.test(path))
    .map((path) => path.replace(ending, ""))
    .filter((folder) => !isPackage(folder));
  if (roots.length > 0) return roots.length === 1 ? moduleAt(files, roots[0], parts) : undefined;
  return { outside: nameOfPackage(rest) };
}

/** Makes a text safe to use in a pattern. */
function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The module in this folder: a file, a package, or only a folder. */
function moduleAt(files: Set<string>, start: string, parts: string[]): Module | undefined {
  const folder = parts.reduce(join, start);
  const own = [`${folder}/__init__.py`, `${folder}/__init__.pyi`, `${folder}.py`, `${folder}.pyi`];
  const path = own.map((option) => option.replace(/^\//, "")).find((option) => files.has(option));
  if (path) return { folder, path };
  const isFolder = [...files].some((other) => other.startsWith(`${folder}/`) && /\.pyi?$/.test(other));
  return isFolder ? { folder } : undefined;
}

/** Puts a name after a folder. */
function join(folder: string, name: string): string {
  return folder ? `${folder}/${name}` : name;
}

/** Finds a name in a module, also when that module got it from another one. */
export async function findInModule(
  project: Project,
  module: ModuleTarget,
  name: string,
  visited = new Set<string>(),
): Promise<Target[]> {
  if (!module) return [];
  if ("outside" in module) return [module];
  const key = `${module.folder} ${name}`;
  if (visited.has(key)) return [];
  visited.add(key);

  const files = await project.files();
  const file = module.path ? await project.open(module.path) : undefined;
  if (file) {
    const own = lastValue(bindingsIn(file, name, file.root), file.root);
    const targets: Target[] = [];
    for (const one of own) targets.push(...(await followImport(project, one, visited)));
    if (targets.length > 0) return withoutRepeats(targets);
  }
  const inside = isPackageFile(module.path) ? moduleAt(files, module.folder, [name]) : undefined;
  if (inside?.path) return [{ path: inside.path }];
  if (!file) return [];

  const found: Target[] = [];
  for (const statement of file.root.descendantsOfType("import_from_statement")) {
    if (!statement || !childOfType(statement, "wildcard_import")) continue;
    const source = await findModule(project, file.path, statement.childForFieldName("module_name")!.text);
    found.push(...(await findInModule(project, source, name, visited)));
  }
  return ownFirst(found);
}

/** Says if this is a folder with modules in it. */
function isPackageFile(path: string | undefined): boolean {
  return path === undefined || /(^|\/)__init__\.pyi?$/.test(path);
}

/** What an import brings in: the module, and the name in it. */
export function readImport(node: Node): { module: string; name?: string } | undefined {
  const statement = parentOfType(node, "import_statement", "import_from_statement", "future_import_statement");
  if (!statement || parentOfType(node, "block", "module")!.startIndex > statement.startIndex) return undefined;
  if (statement.type === "future_import_statement") return { module: "__future__", name: node.text };
  const holder = node.parent!.type === "aliased_import" ? node.parent! : undefined;
  const dotted = holder ? holder.childForFieldName("name")! : node.parent!;
  const parts = childrenOf(dotted).map(({ text }) => text);
  const upToHere = parts.slice(0, childrenOf(dotted).findIndex((one) => isSameNode(one, node)) + 1);

  if (statement.type === "import_statement") return { module: (holder ? parts : upToHere).join(".") };
  const source = statement.childForFieldName("module_name")!;
  const isInSource = node.startIndex >= source.startIndex && node.endIndex <= source.endIndex;
  if (!isInSource) return { module: source.text, name: parts.join(".") };
  return { module: (childOfType(source, "import_prefix")?.text ?? "") + upToHere.join(".") };
}

/** Goes on to where an imported name is really made. */
export async function followImport(project: Project, found: Definition, visited = new Set<string>()): Promise<Target[]> {
  const imported = readImport(found.node);
  if (!imported) return [found];
  const module = await findModule(project, found.file.path, imported.module);
  if (imported.name === undefined) return wholeModule(module);
  const targets = await findInModule(project, module, imported.name, visited);
  return targets.filter((one) => !isDefinition(one) || !isSameNode(one.node, found.node));
}

/** The file of a module as an answer. */
export function wholeModule(module: ModuleTarget): Target[] {
  if (!module) return [];
  if ("outside" in module) return [module];
  return module.path ? [{ path: module.path }] : [];
}

/** The module of a file. */
export function moduleOf(path: string): Module {
  const isPackage = isPackageFile(path);
  return { path, folder: isPackage ? folderOf(path) : path.replace(/\.pyi?$/, "") };
}
