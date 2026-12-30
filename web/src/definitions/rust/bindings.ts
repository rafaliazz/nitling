/** Where Rust makes names, and where you can see them. */

import type { Node } from "web-tree-sitter";
import { findNames } from "../project.ts";
import type { SourceFile } from "../project.ts";
import { childOfType, childrenOf, isInside, isSameNode, parentOfType } from "../syntax.ts";
import type { Binding, Definition, Kind } from "../syntax.ts";

export type Role = "value" | "type" | "macro" | "any";

const itemKinds: Record<string, Kind> = {
  function_item: "function",
  function_signature_item: "function",
  struct_item: "class",
  union_item: "class",
  enum_item: "class",
  trait_item: "type",
  type_item: "type",
  associated_type: "type",
  const_item: "variable",
  static_item: "variable",
  mod_item: "module",
  macro_definition: "macro",
  enum_variant: "variant",
  field_declaration: "property",
  type_parameter: "type",
  const_parameter: "variable",
};

const patterns = new Set([
  "tuple_pattern",
  "struct_pattern",
  "tuple_struct_pattern",
  "field_pattern",
  "ref_pattern",
  "mut_pattern",
  "reference_pattern",
  "slice_pattern",
  "or_pattern",
  "captured_pattern",
  "match_pattern",
]);

const loops = ["loop_expression", "while_expression", "for_expression", "block"];

/** Says if the name is made here, what it is, and in which part of the code it counts. */
export function bindingOf(node: Node): Binding | undefined {
  const parent = node.parent;
  if (!parent || !/identifier$/.test(node.type)) return undefined;
  const isName = isSameNode(parent.childForFieldName("name"), node);
  const kind = isName ? itemKinds[parent.type] : undefined;
  if (kind) return itemBinding(parent, kind);
  if (parent.type === "lifetime" && parent.parent?.type === "lifetime_parameter") {
    return { kind: "type", scope: parent.parent.parent?.parent ?? undefined };
  }
  if (parent.type === "label" && loops.includes(parent.parent?.type ?? "")) {
    return { kind: "variable", scope: parent.parent! };
  }
  if (isImportedName(node)) return { kind: "import", scope: holderOfItems(node) };
  return patternBinding(node);
}

/** The name of a function, a type, a module and so on. */
function itemBinding(item: Node, kind: Kind): Binding {
  if (/_parameter$/.test(item.type)) return { kind, scope: item.parent?.parent ?? undefined };
  const holder = item.parent!;
  const isMember = holder.type === "declaration_list" && /^(impl|trait)_item$/.test(holder.parent!.type);
  if (isMember) return { kind: kind === "function" ? "method" : kind };
  return /^(enum_variant|field_declaration)$/.test(item.type) ? { kind } : { kind, scope: holderOfItems(item) };
}

/** The block, module or file around a piece of code. */
export function holderOfItems(node: Node): Node {
  return parentOfType(node, "block", "declaration_list", "source_file")!;
}

/** Says if a `use` makes this name here. */
export function isImportedName(node: Node): boolean {
  const parent = node.parent!;
  const field = (name: string) => isSameNode(parent.childForFieldName(name), node);
  if (parent.type === "extern_crate_declaration") return field("alias");
  if (!parentOfType(node, "use_declaration")) return false;
  if (parent.type === "use_as_clause") return field("alias");
  if (parent.type === "scoped_use_list") return listsItself(parent);
  if (parent.type !== "scoped_identifier") return true;
  if (!field("name")) return false;
  const holder = parent.parent!;
  if (holder.type === "scoped_use_list") return listsItself(holder);
  return /^(use_declaration|use_list)$/.test(holder.type);
}

/** Says if there is a `self` in the list, as in `use a::{self, b}`. */
function listsItself(list: Node): boolean {
  return childOfType(list.childForFieldName("list"), "self") !== undefined;
}

/**
 * A name in a `let`, a `match`, a loop or a parameter.
 * A capital letter means an existing type or constant, so that isn't a new name.
 */
function patternBinding(node: Node): Binding | undefined {
  if (!/^(identifier|shorthand_field_identifier)$/.test(node.type) || /^[A-Z]/.test(node.text)) return undefined;
  const pattern = outermostPattern(node);
  const holder = pattern?.parent;
  if (!holder) return undefined;
  if (holder.type === "closure_parameters") return { kind: "parameter", scope: holder.parent! };
  if (!isSameNode(holder.childForFieldName("pattern"), pattern)) return undefined;
  switch (holder.type) {
    case "parameter":
      return { kind: "parameter", scope: holder.parent!.parent! };
    case "let_declaration":
      return { kind: "variable", scope: parentOfType(holder, "block") };
    case "let_condition":
      return { kind: "variable", scope: parentOfType(holder, "if_expression", "while_expression", "match_arm", "block") };
    case "for_expression":
    case "match_arm":
      return { kind: "variable", scope: holder };
  }
  return undefined;
}

/** The whole pattern around a name. */
export function outermostPattern(node: Node): Node | undefined {
  let current = node;
  while (patterns.has(current.parent!.type)) {
    const parent = current.parent!;
    const isPart = ["type", "condition"].some((name) => isSameNode(parent.childForFieldName(name), current));
    const isFieldName =
      parent.type === "field_pattern" &&
      current.type !== "shorthand_field_identifier" &&
      isSameNode(parent.childForFieldName("name"), current);
    if (isPart || isFieldName) return undefined;
    current = parent;
  }
  return current;
}

/** The closest name inside of a function. Items in modules are found in `modules.ts`. */
export function findInScopes(file: SourceFile, name: string, from: Node, role: Role): Definition[] {
  const visible = findNames(file, name).flatMap((node) => {
    const binding = bindingOf(node);
    if (!binding?.scope || !isInside(from, binding.scope) || !fits(node, role, from)) return [];
    if (/^(source_file|declaration_list)$/.test(binding.scope.type)) return [];
    if (!isImportedName(node) && !isItem(node) && !isAlreadyMade(node, from)) return [];
    return [{ file, node, kind: binding.kind, scope: binding.scope }];
  });
  const size = ({ scope }: { scope: Node }) => scope.endIndex - scope.startIndex;
  const smallest = Math.min(...visible.map(size));
  const closest = visible.filter((found) => size(found) === smallest);
  const isInOrPattern = closest.length > 1 && parentOfType(closest.at(-1)!.node, "or_pattern") !== undefined;
  return isInOrPattern ? closest.slice(0, 1) : closest.slice(-1);
}

/** Says if it is a function, a type or something like it, which you can use before its line. */
function isItem(node: Node): boolean {
  return node.parent!.type in itemKinds;
}

/** Says if a variable exists here already, because Rust lets you use a name again. */
function isAlreadyMade(node: Node, from: Node): boolean {
  const holder = outermostPattern(node)?.parent;
  if (holder?.type === "let_declaration") return from.startIndex >= holder.endIndex;
  if (holder?.type === "for_expression") return isInside(from, holder.childForFieldName("body")!);
  if (holder?.type !== "let_condition") return true;
  const choice = parentOfType(holder, "if_expression", "while_expression", "match_arm", "block");
  const otherwise = choice?.childForFieldName("alternative");
  return from.startIndex >= holder.endIndex && !(otherwise && isInside(from, otherwise));
}

/** Says if a definition is of the wanted kind: a type, a value or a macro. */
export function fits(node: Node, role: Role, from: Node): boolean {
  const { type } = node.parent!;
  const isLifetime = type === "lifetime" || type === "label";
  if (isLifetime !== /^(lifetime|label)$/.test(from.parent?.type ?? "")) return false;
  if (isLifetime) return (type === "label") === (from.parent!.type === "label");
  if (role === "any" || isImportedName(node)) return true;
  if (role === "macro") return type === "macro_definition";
  const isType = /^(struct_item|union_item|enum_item|trait_item|type_item|mod_item|type_parameter)$/.test(type);
  return role === "type" ? isType : type === "struct_item" || !isType && type !== "macro_definition";
}

/** The items with this name in one module. */
export function itemsIn(file: SourceFile, name: string, holder: Node, role: Role, from: Node): Definition[] {
  return findNames(file, name).flatMap((node) => {
    const binding = bindingOf(node);
    const isHere = binding?.scope && isSameNode(binding.scope, holder) && fits(node, role, from);
    return isHere ? [{ file, node, kind: binding.kind }] : [];
  });
}

/** The type without `&` and without what is between `<` and `>`. */
export function baseType(node: Node | null | undefined): Node | undefined {
  if (!node) return undefined;
  if (node.type === "generic_type") return baseType(node.childForFieldName("type"));
  if (node.type === "reference_type") return baseType(node.childForFieldName("type"));
  return node;
}

/** The fields, variants or functions with this name in an item. */
export function membersInItem(file: SourceFile, item: Node, name: string): Definition[] {
  const body = item.childForFieldName("body");
  return childrenOf(body).flatMap((member) => {
    const node = member.childForFieldName("name");
    if (node?.text !== name) return [];
    return [{ file, node, kind: bindingOf(node)?.kind ?? "property" }];
  });
}
