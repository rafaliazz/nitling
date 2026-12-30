/** Follows Rust paths like `crate::a::b` through modules, files and crates. */

import type { Node } from "web-tree-sitter";
import type { Project, SourceFile } from "../project.ts";
import { childOfType, childrenOf, folderOf, isDefinition, isOutside, isSameNode, joinPath, keyOf, parentOfType, withoutRepeats } from "../syntax.ts";
import type { Definition, Target } from "../syntax.ts";
import { findInScopes, holderOfItems, isImportedName, itemsIn, membersInItem } from "./bindings.ts";
import type { Role } from "./bindings.ts";
import { isInPrelude, standardCrates } from "./library.ts";

export type Module = { file: SourceFile; holder: Node };
export type Place = { module: Module } | Target;
export type FindMember = (item: Definition, name: string) => Promise<Target[]>;

/** The questions about modules. */
export function readModules(project: Project, findMember: FindMember) {
  /** The module that a piece of code is in. */
  function moduleAround(file: SourceFile, node: Node): Module {
    let holder = holderOfItems(node);
    while (holder.type !== "source_file" && holder.parent?.type !== "mod_item") holder = holderOfItems(holder);
    return { file, holder };
  }

  /** The module above. For a file, that is the file with the `mod` line for it. */
  async function parentOf({ file, holder }: Module): Promise<Module | undefined> {
    if (holder.type !== "source_file") return moduleAround(file, holder.parent!);
    const files = await project.files();
    const { folder, name } = ownPlace(file.path);
    const options = [`${folder}/mod.rs`, `${folder}/lib.rs`, `${folder}/main.rs`, `${folder}.rs`];
    for (const option of options.map((path) => path.replace(/^\//, ""))) {
      if (option === file.path || !files.has(option)) continue;
      const other = await project.open(option);
      const [declared] = other ? itemsIn(other, name, other.root, "type", other.root) : [];
      if (declared?.node.parent!.type === "mod_item") return { file: other!, holder: other!.root };
    }
    return undefined;
  }

  /** The top of the crate, like `lib.rs` or `main.rs`. */
  async function rootOf(module: Module): Promise<Module> {
    const parent = await parentOf(module);
    return parent ? rootOf(parent) : module;
  }

  /** The module behind a `mod` line: in the same file, or in a file of its own. */
  async function childOf({ file, holder }: Module, item: Node): Promise<Module | undefined> {
    const body = item.childForFieldName("body");
    if (body) return { file, holder: body };
    const written = writtenPath(item);
    const inside: string[] = [];
    for (let around = holder; around.type !== "source_file"; around = holderOfItems(around.parent!)) {
      if (around.parent?.type === "mod_item") inside.unshift(around.parent.childForFieldName("name")!.text);
    }
    const files = await project.files();
    const { folder, name } = ownPlace(file.path);
    const isRoot = /^(mod|lib|main|build)\.rs$/.test(file.path.split("/").at(-1)!) || !(await parentOf({ file, holder: file.root }));
    const start = [isRoot ? folderOf(file.path) : `${folder}/${name}`, ...inside].join("/");
    const child = item.childForFieldName("name")!.text;
    const options = written
      ? [joinPath(folderOf(file.path), written)]
      : [`${start}/${child}.rs`, `${start}/${child}/mod.rs`].map((path) => path.replace(/^\//, ""));
    const path = options.find((option) => option !== undefined && files.has(option));
    const opened = path ? await project.open(path) : undefined;
    return opened && { file: opened, holder: opened.root };
  }

  /** Finds a name in a module: made there, brought in by a `use`, or through a `use a::*`. */
  async function findInModule(module: Module, name: string, role: Role, visited = new Set<string>()): Promise<Place[]> {
    const { file, holder } = module;
    const key = `${file.path} ${holder.id} ${name} ${role}`;
    if (visited.has(key)) return [];
    visited.add(key);
    const own = itemsIn(file, name, holder, role, holder);
    const items = own.filter(({ node }) => !isImportedName(node));
    if (items.length > 0) return Promise.all(items.map((one) => asPlace(module, one)));
    const imported: Place[] = [];
    for (const one of own) imported.push(...(await followImport(one, role, visited)));
    if (imported.length > 0) return withoutSame(imported);
    return findThroughStars(module, name, role, visited);
  }

  /** Looks in every module that is brought in with a star. */
  async function findThroughStars(module: Module, name: string, role: Role, visited: Set<string>): Promise<Place[]> {
    const { file, holder } = module;
    const found: Place[] = [];
    for (const star of holder.descendantsOfType("use_wildcard")) {
      if (!star || !isSameNode(holderOfItems(star), holder)) continue;
      const path = childrenOf(star)[0];
      if (!path) continue;
      for (const place of await resolvePath(file, path, "type", visited)) {
        if (!isOutsidePlace(place)) found.push(...(await findInside(place, name, role, visited)));
      }
    }
    const outside = found.length > 0 ? await outsideStars(module, visited) : [];
    return [...found, ...outside.slice(0, 1)];
  }

  /** The crates outside of the repo that are brought in with a star. */
  async function outsideStars({ file, holder }: Module, visited = new Set<string>()): Promise<Place[]> {
    const found: Place[] = [];
    for (const star of holder.descendantsOfType("use_wildcard")) {
      const path = star && isSameNode(holderOfItems(star), holder) ? childrenOf(star)[0] : undefined;
      if (path) found.push(...(await resolvePath(file, path, "type", visited)).filter(isOutsidePlace));
    }
    return withoutSame(found);
  }

  /** Turns a `mod` line into the module itself. */
  async function asPlace(module: Module, one: Definition): Promise<Place> {
    if (one.node.parent!.type !== "mod_item") return one;
    const child = await childOf(module, one.node.parent!);
    return child ? { module: child } : one;
  }

  /** Goes on to where a name in a `use` is really made. */
  async function followImport(one: Definition, role: Role, visited = new Set<string>()): Promise<Place[]> {
    const key = `import ${one.file.path} ${one.node.id}`;
    if (visited.has(key)) return [];
    visited.add(key);
    const parent = one.node.parent!;
    if (parent.type === "extern_crate_declaration") return findCrate(one.file, parent.childForFieldName("name")!.text);
    if (parent.type === "use_as_clause") return resolvePath(one.file, parent.childForFieldName("path")!, role, visited);
    const isLast = parent.type === "scoped_identifier" && isSameNode(parent.childForFieldName("name"), one.node);
    return resolvePath(one.file, isLast ? parent : one.node, role, visited);
  }

  /** Follows a path from left to right. */
  async function resolvePath(file: SourceFile, path: Node, role: Role, visited = new Set<string>()): Promise<Place[]> {
    const name = path.childForFieldName("name");
    if (!name) return resolveFirst(file, path, role, visited);
    const before = path.childForFieldName("path");
    if (!before) return findCrate(file, name.text);
    const places = await resolvePath(file, before.type === "generic_type" ? before.childForFieldName("type")! : before, "type", visited);
    const found: Place[] = [];
    for (const place of places) found.push(...(await findInside(place, name.text, role, visited)));
    return found;
  }

  /** Finds the first name of a path. `crate`, `self`, `super` and `Self` have their own meaning. */
  async function resolveFirst(file: SourceFile, node: Node, role: Role, visited: Set<string>): Promise<Place[]> {
    const module = moduleAround(file, node);
    const list = parentOfType(node, "use_list")?.parent;
    const isInList = list?.type === "scoped_use_list" && isInsideList(list, node);
    if (isInList) {
      const before = list.childForFieldName("path")!;
      const places = await resolvePath(file, before, "type", visited);
      if (node.type === "self") return places;
      const found: Place[] = [];
      for (const place of places) found.push(...(await findInside(place, node.text, role, visited)));
      return found;
    }
    if (node.type === "crate") return [{ module: await rootOf(module) }];
    if (node.type === "self") return [{ module }];
    if (node.type === "super") {
      const parent = await parentOf(module);
      return parent ? [{ module: parent }] : [];
    }
    if (node.text === "Self") return ownType(file, node, visited);
    if (parentOfType(node, "use_declaration") === undefined) {
      const [local] = findInScopes(file, node.text, node, role);
      if (local) return isImportedName(local.node) ? followImport(local, role, visited) : [local];
    }
    const found = await findInModule(module, node.text, role, new Set(visited));
    if (found.length > 0) return found;
    const inCrate = await findCrate(file, node.text);
    return inCrate.length > 0 ? inCrate : outsideStars(module, new Set(visited));
  }

  /** Says if a name is between the braces of a `use a::{b, c}`. */
  function isInsideList(list: Node, node: Node): boolean {
    const items = list.childForFieldName("list")!;
    return node.startIndex >= items.startIndex && node.endIndex <= items.endIndex;
  }

  /** What `Self` means here. */
  async function ownType(file: SourceFile, node: Node, visited: Set<string>): Promise<Place[]> {
    const own = parentOfType(node, "impl_item", "trait_item", "struct_item", "enum_item");
    if (!own) return [];
    if (own.type !== "impl_item") return [{ file, node: own.childForFieldName("name")!, kind: "class" }];
    const written = own.childForFieldName("type")!;
    const type = written.type === "generic_type" ? written.childForFieldName("type")! : written;
    return resolvePath(file, type, "type", visited);
  }

  /** Finds a name in a module or in a type. */
  async function findInside(place: Place, name: string, role: Role, visited = new Set<string>()): Promise<Place[]> {
    if ("module" in place) return findInModule(place.module, name, role, visited);
    if (isOutside(place)) return [place];
    if (!isDefinition(place)) return [];
    const item = place.node.parent!;
    const variants = item.type === "enum_item" ? membersInItem(place.file, item, name) : [];
    return variants.length > 0 ? variants : findMember(place, name);
  }

  /** A crate in the repo, one of Rust itself, or one from outside. */
  async function findCrate(file: SourceFile, name: string): Promise<Place[]> {
    if (standardCrates.has(name)) return [{ outside: "std" }];
    const root = await rootOf({ file, holder: file.root });
    const [declared] = itemsIn(root.file, name, root.holder, "any", root.holder);
    const declaration = declared?.node.parent;
    const renamed = declaration?.type === "extern_crate_declaration" ? declaration.childForFieldName("name")!.text : name;
    if (renamed !== name) return findCrate(root.file, renamed);
    const { isNeeded, original } = await findDependency(file, name);
    const files = await project.files();
    const manifests = [...files].filter((path) => /(^|\/)Cargo\.toml$/.test(path)).slice(0, 100);
    await project.readTexts(manifests);
    for (const path of manifests) {
      const text = (await project.readText(path)) ?? "";
      const own = /\[package\][^[]*?\bname\s*=\s*"([^"]+)"/.exec(text)?.[1]?.replaceAll("-", "_");
      if (own !== original) continue;
      const library = /\[lib\][^[]*?\bpath\s*=\s*"([^"]+)"/.exec(text)?.[1] ?? "src/lib.rs";
      const opened = await project.open(joinPath(folderOf(path), library) ?? "");
      return opened ? [{ module: { file: opened, holder: opened.root } }] : [];
    }
    if (isInPrelude(name)) return [{ outside: "std" }];
    return isNeeded ? [{ outside: original }] : [];
  }

  /** Looks in `Cargo.toml` if the crate is needed there, and if it has another name. */
  async function findDependency(file: SourceFile, name: string): Promise<{ isNeeded: boolean; original: string }> {
    const written = new RegExp(`^[ \\t]*(\\[.*dependencies\\.)?"?${name.replaceAll("_", "[-_]")}"?[ \\t]*[\\].=]`, "m");
    for (let folder = folderOf(file.path); ; folder = folderOf(folder)) {
      const text = (await project.readText(folder ? `${folder}/Cargo.toml` : "Cargo.toml")) ?? "";
      const found = written.exec(text);
      if (found) {
        const details = found[1] ? text.slice(found.index + found[0].length).split("\n[")[0] : text.slice(found.index).split("\n")[0];
        const renamed = /\bpackage\s*=\s*"([^"]+)"/.exec(details)?.[1];
        return { isNeeded: true, original: (renamed ?? name).replaceAll("-", "_") };
      }
      if (folder === "") return { isNeeded: false, original: name };
    }
  }

  return { moduleAround, resolvePath, findInside, childOf };
}

/** Says if it is made outside of the repo. */
export function isOutsidePlace(place: Place): boolean {
  return !("module" in place) && isOutside(place);
}

/** Turns modules into places that you can go to. */
export function asTargets(places: Place[]): Target[] {
  return withoutRepeats(
    places.map((place) => {
      if (!("module" in place)) return place;
      const { file, holder } = place.module;
      const name = holder.parent?.childForFieldName("name");
      return name ? { file, node: name, kind: "module" as const } : { path: file.path };
    }),
  );
}

/** Every place only once. */
function withoutSame(places: Place[]): Place[] {
  const seen = new Set<string>();
  return places.filter((place) => {
    const [target] = asTargets([place]);
    const key = keyOf(target);
    return !seen.has(key) && seen.add(key);
  });
}

/** The folder and the name of a module. For `a/mod.rs` the name is `a`. */
function ownPlace(path: string): { folder: string; name: string } {
  const folder = folderOf(path);
  const name = path.slice(folder ? folder.length + 1 : 0).replace(/\.rs$/, "");
  if (name !== "mod") return { folder, name };
  return { folder: folderOf(folder), name: folder.split("/").at(-1)! };
}

/** The file in a line like `#[path = "other.rs"]`. */
function writtenPath(item: Node): string | undefined {
  for (let before = item.previousNamedSibling; before?.type === "attribute_item"; before = before.previousNamedSibling) {
    const attribute = childOfType(before, "attribute");
    if (childrenOf(attribute)[0]?.text === "path") return /"(.*)"/.exec(attribute!.text)?.[1];
  }
  return undefined;
}
