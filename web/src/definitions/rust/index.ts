/** The rules for Rust: from a name to where it is made. */

import type { Node } from "web-tree-sitter";
import type { Language } from "../language.ts";
import type { Project, SourceFile } from "../project.ts";
import { isSameNode, parentOfType } from "../syntax.ts";
import type { Kind, Target } from "../syntax.ts";
import { baseType, bindingOf, findInScopes, isImportedName } from "./bindings.ts";
import type { Role } from "./bindings.ts";
import { asTargets } from "./modules.ts";
import { readTypes } from "./types.ts";

const names = new Set(["identifier", "type_identifier", "field_identifier", "shorthand_field_identifier"]);

export const rust: Language = {
  isName: ({ type }) => names.has(type),
  bindingOf,
  resolve,
  wantedKinds,
};

/** Looks at where the name is used, and follows it: a module, a field, or a path like `a::b`. */
async function resolve(project: Project, file: SourceFile, node: Node): Promise<Target[]> {
  const types = readTypes(project);
  const { modules } = types;
  const parent = node.parent!;
  const isField = (name: string) => isSameNode(parent.childForFieldName(name), node);

  if (parent.type === "mod_item" && isField("name") && !parent.childForFieldName("body")) {
    const child = await modules.childOf(modules.moduleAround(file, parent), parent);
    return child ? [{ path: child.file.path }] : [];
  }
  if (parent.type === "lifetime" || parent.type === "label") {
    if (node.text === "static") return [{ outside: "Rust" }];
    return findInScopes(file, node.text, node, "any");
  }
  if (node.text === "Self") {
    const own = parentOfType(node, "impl_item", "trait_item");
    const type = own && (own.childForFieldName("type") ?? own.childForFieldName("name"));
    if (type) return [{ file, node: baseType(type)!, kind: "class" }];
  }
  if (parent.type === "field_expression" && isField("field")) return types.valueTargets(file, parent);
  if (parent.type === "field_initializer" && isField("field")) {
    return types.fieldOf(await types.interpretStruct(file, parentOfType(node, "struct_expression")!), node.text);
  }
  if (parent.type === "field_pattern" && isField("name")) {
    return types.fieldOf(await types.interpretStruct(file, parentOfType(node, "struct_pattern")!), node.text);
  }
  if (!isImportedName(node) && bindingOf(node)) return [];
  if (parentOfType(node, "attribute_item", "inner_attribute_item")) return resolveInAttribute();

  const isLast = /^scoped_(type_)?identifier$/.test(parent.type) && isField("name");
  return asTargets(await modules.resolvePath(file, isLast ? parent : node, roleOf(file, node)));

  /** Names in `#[...]` are often from Rust itself. */
  async function resolveInAttribute(): Promise<Target[]> {
    const found = asTargets(await modules.resolvePath(file, node, "any"));
    return found.length > 0 ? found : [{ outside: "Rust" }];
  }
}

/** Says if a type, a value or a macro is meant. In Rust they can have the same name. */
function roleOf(file: SourceFile, node: Node): Role {
  const parent = node.parent!;
  if (file.text[node.endIndex] === "!" && file.text[node.endIndex + 1] !== "=") return "macro";
  if (parentOfType(node, "use_declaration")) return "any";
  const isBefore = isSameNode(parent.childForFieldName("path"), node);
  const whole = /^scoped_/.test(parent.type) && !isBefore ? parent : node;
  const isBeforeMore = isSameNode(whole.parent?.childForFieldName("path"), whole);
  return isBefore || isBeforeMore || node.type === "type_identifier" ? "type" : "value";
}

/** What the name most likely is, to put the best guess first. */
function wantedKinds(node: Node): Kind[] {
  const parent = node.parent!;
  if (node.type === "type_identifier") return ["class", "type"];
  if (parent.type === "field_expression") {
    const isCalled = isSameNode(parent.parent?.childForFieldName("function"), parent);
    return isCalled ? ["method"] : ["property", "method"];
  }
  if (/field/.test(node.type) || /^field_/.test(parent.type)) return ["property"];
  if (isSameNode(parent.childForFieldName("path"), node)) return ["module", "class", "type"];
  return ["function", "method", "class", "variant", "variable", "macro"];
}
