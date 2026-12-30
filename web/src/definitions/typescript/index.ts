/** The rules for TypeScript and JavaScript: from a name to where it is made. */

import type { Node } from "web-tree-sitter";
import type { Language } from "../language.ts";
import type { Project, SourceFile } from "../project.ts";
import { childrenOf, isSameNode, parentOfType } from "../syntax.ts";
import type { Kind, Target } from "../syntax.ts";
import { bindingOf, findInScope, isModuleFile, outermostPattern } from "./bindings.ts";
import { findExport, findModule, readImport, sourceOf } from "./modules.ts";
import type { ModuleTarget } from "./modules.ts";
import { nameOfGlobal, readTypes } from "./types.ts";

const names = new Set([
  "identifier",
  "type_identifier",
  "property_identifier",
  "private_property_identifier",
  "shorthand_property_identifier",
  "shorthand_property_identifier_pattern",
  "statement_identifier",
]);

export const typescript: Language = {
  isName: ({ type }) => names.has(type),
  bindingOf,
  resolve,
  wantedKinds,
};

/** Looks at where the name is used, and follows it: an import, a type or something after a dot. */
async function resolve(project: Project, file: SourceFile, node: Node): Promise<Target[]> {
  const types = readTypes(project);
  const parent = node.parent!;
  const isField = (name: string) => isSameNode(parent.childForFieldName(name), node);

  if (node.type === "string_fragment") return resolvePath(project, file, node);
  const imported = readImport(node);
  if (imported) {
    const target = await findModule(project, file.path, imported.source);
    if (!target || imported.name === undefined || "outside" in target) return target ? [target] : [];
    return findValueOrType(project, target, imported.name);
  }
  if (parent.type === "export_specifier") return resolveExported(project, file, node);

  switch (node.type) {
    case "type_identifier": {
      if (parent.type === "nested_type_identifier") return types.resolveNested(file, node);
      if (bindingOf(node)) return [];
      return orGlobal(file, node, await types.findName(file, node, true));
    }
    case "statement_identifier":
      return findInScope(file, node.text, node, false);
    case "shorthand_property_identifier_pattern":
      return types.membersOf(await sourceOfPattern(node), node.text);
    case "property_identifier":
    case "private_property_identifier": {
      if (parent.type === "member_expression") {
        return types.membersOf(await types.typeOf(file, parent.childForFieldName("object")), node.text);
      }
      if (parent.type === "pair_pattern") return types.membersOf(await sourceOfPattern(parent), node.text);
      if (parent.type === "pair") return types.findKey(file, parent.parent!, node.text);
      if (parent.type === "jsx_attribute") return types.findAttribute(file, parent);
      return [];
    }
    case "identifier": {
      if (bindingOf(node)) return [];
      if (/^nested_(type_)?identifier$/.test(parent.type)) {
        if (!isField("module") && !isField("object")) return types.resolveNested(file, node);
        return orGlobal(file, node, await types.findName(file, node, true));
      }
      const isTag = /^jsx_(opening|closing|self_closing)_element$/.test(parent.type);
      if (isTag && /^[a-z]/.test(node.text)) return [{ outside: "HTML" }];
      if (isField("property")) return types.membersOf(await types.typeOf(file, parent.childForFieldName("object")), node.text);
    }
  }
  return orGlobal(file, node, await types.findName(file, node));

  /** The type of what is taken apart in `const { a } = value`. */
  async function sourceOfPattern(inner: Node) {
    const pattern = outermostPattern(inner.type === "pair_pattern" ? inner.childForFieldName("value")! : inner);
    if (!pattern) return undefined;
    const source = await types.typeOfPattern(file, pattern);
    const container = parentOfType(inner, "object_pattern")!;
    return isSameNode(container, pattern) ? source : types.typeInPattern(file, container, source);
  }
}

/** A name that nobody made in a module comes from the browser or the language. */
function orGlobal(file: SourceFile, node: Node, found: Target[]): Target[] {
  if (found.length > 0 || !isModuleFile(file)) return found;
  return [{ outside: nameOfGlobal(node.text) }];
}

/** The file behind the path in an import. */
async function resolvePath(project: Project, file: SourceFile, node: Node): Promise<Target[]> {
  const holder = node.parent!.parent!;
  const isModulePath =
    sourceOf(holder) !== undefined ||
    (holder.type === "arguments" && /^(import|require)$/.test(holder.parent?.childForFieldName("function")?.text ?? ""));
  const target = isModulePath ? await findModule(project, file.path, node.text) : undefined;
  return target ? [target] : [];
}

/** The name in an `export { a }`, also when it comes out of another file. */
async function resolveExported(project: Project, file: SourceFile, node: Node): Promise<Target[]> {
  const source = sourceOf(parentOfType(node, "export_statement"));
  const name = node.parent!.childForFieldName("name")!.text;
  if (source !== undefined) return findValueOrType(project, await findModule(project, file.path, source), name);
  const exported = node.parent!.childForFieldName("alias")?.text ?? name;
  return findValueOrType(project, { path: file.path }, exported);
}

/** Looks for a value first and then for a type, because both can have the same name. */
async function findValueOrType(project: Project, target: ModuleTarget, name: string): Promise<Target[]> {
  const asValue = await findExport(project, target, name, false);
  return asValue.length > 0 ? asValue : findExport(project, target, name, true);
}

/** What the name most likely is, to put the best guess first. */
function wantedKinds(node: Node): Kind[] {
  const parent = node.parent!;
  if (node.type === "type_identifier") return ["type", "class"];
  if (node.type.includes("property_identifier")) {
    const isCalled = isSameNode(parent.parent?.childForFieldName("function"), parent);
    return isCalled ? ["method", "property", "key"] : ["property", "method", "key"];
  }
  const isCalled = parent.type === "call_expression" || parent.type === "new_expression";
  if (isCalled && !isSameNode(childrenOf(parent).at(-1), node)) return ["function", "class"];
  return ["variable", "function", "class", "type"];
}

