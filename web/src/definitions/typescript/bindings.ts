/** Where TypeScript makes names, and where you can see them. */

import type { Node } from "web-tree-sitter";
import { findNames } from "../project.ts";
import type { SourceFile } from "../project.ts";
import { isInside, isSameNode, parentOfType } from "../syntax.ts";
import type { Binding, Definition, Kind } from "../syntax.ts";

const patterns = new Set([
  "array_pattern",
  "object_pattern",
  "pair_pattern",
  "rest_pattern",
  "assignment_pattern",
  "object_assignment_pattern",
]);

const functions = [
  "function_declaration",
  "function_expression",
  "generator_function_declaration",
  "generator_function",
  "arrow_function",
  "method_definition",
];

const blocks = [
  "statement_block",
  "program",
  "for_statement",
  "for_in_statement",
  "switch_body",
  "class_static_block",
];

const declarationKinds: Record<string, Kind> = {
  function_declaration: "function",
  generator_function_declaration: "function",
  function_signature: "function",
  class_declaration: "class",
  abstract_class_declaration: "class",
  interface_declaration: "type",
  type_alias_declaration: "type",
  enum_declaration: "type",
  internal_module: "module",
  module: "module",
};

const memberKinds: Record<string, Kind> = {
  method_definition: "method",
  method_signature: "method",
  abstract_method_signature: "method",
  public_field_definition: "property",
  field_definition: "property",
  property_signature: "property",
  enum_assignment: "property",
  enum_body: "property",
};

/** Says if the name is made here, what it is, and in which part of the code it counts. */
export function bindingOf(node: Node): Binding | undefined {
  const outer = outermostPattern(node);
  const parent = outer?.parent;
  if (!outer || !parent) return undefined;
  const isField = (name: string) => isSameNode(parent.childForFieldName(name), outer);

  switch (parent.type) {
    case "variable_declarator":
      if (!isField("name")) return undefined;
      return {
        kind: isFunction(parent.childForFieldName("value")) ? "function" : "variable",
        scope: parent.parent?.type === "variable_declaration" ? functionAround(parent) : blockAround(parent),
      };
    case "required_parameter":
    case "optional_parameter":
      return isField("pattern") ? { kind: "parameter", scope: parent.parent?.parent ?? undefined } : undefined;
    case "formal_parameters":
      return { kind: "parameter", scope: parent.parent ?? undefined };
    case "arrow_function":
      return isField("parameter") ? { kind: "parameter", scope: parent } : undefined;
    case "catch_clause":
      return isField("parameter") ? { kind: "variable", scope: parent } : undefined;
    case "for_in_statement":
      return isField("left") && parent.childForFieldName("kind") ? { kind: "variable", scope: parent } : undefined;
    case "function_expression":
    case "generator_function":
    case "class":
      return isField("name") ? { kind: parent.type === "class" ? "class" : "function", scope: parent } : undefined;
    case "import_specifier": {
      const isLocal = isField("alias") || (isField("name") && !parent.childForFieldName("alias"));
      return isLocal ? { kind: "import", scope: programOf(node) } : undefined;
    }
    case "import_clause":
    case "namespace_import":
      return { kind: "import", scope: programOf(node) };
    case "type_parameter":
      return isField("name") ? { kind: "type", scope: parent.parent?.parent ?? undefined } : undefined;
    case "mapped_type_clause":
      return isField("name") ? { kind: "type", scope: parent.parent ?? undefined } : undefined;
    case "infer_type":
      return { kind: "type", scope: parentOfType(parent, "conditional_type") };
    case "pair":
      return isField("key") ? { kind: "key" } : undefined;
    case "labeled_statement":
      return isField("label") ? { kind: "variable", scope: parent } : undefined;
  }
  if (!isField("name") && parent.type !== "enum_body") return undefined;
  const kind = declarationKinds[parent.type];
  if (kind) return { kind, scope: blockAround(parent) };
  const memberKind = memberKinds[parent.type];
  return memberKind && { kind: memberKind };
}

/** The whole pattern around a name. Nothing when it is a key or a value in it. */
export function outermostPattern(node: Node): Node | undefined {
  let current = node;
  while (current.parent && patterns.has(current.parent.type)) {
    const { parent } = current;
    const isValue = isSameNode(parent.childForFieldName("right"), current);
    const isKey = isSameNode(parent.childForFieldName("key"), current);
    if (isValue || isKey) return undefined;
    current = parent;
  }
  return current;
}

/** Says if this is a function that is used as a value. */
export function isFunction(node: Node | null | undefined): boolean {
  return node?.type === "arrow_function" || node?.type === "function_expression";
}

/** The function around a piece of code, or the whole file. */
export function functionAround(node: Node): Node {
  return parentOfType(node, ...functions, "program") ?? node;
}

/** The block around a piece of code. */
function blockAround(node: Node): Node | undefined {
  return parentOfType(node, ...blocks);
}

/** The whole file. */
function programOf(node: Node): Node | undefined {
  return parentOfType(node, "program");
}

const typesOnly = new Set<string>(["interface_declaration", "type_alias_declaration", "type_parameter"]);
const alsoTypes = new Set<string>([
  ...typesOnly,
  "class_declaration",
  "abstract_class_declaration",
  "class",
  "enum_declaration",
  "import_specifier",
  "import_clause",
  "namespace_import",
  "internal_module",
  "module",
  "mapped_type_clause",
  "infer_type",
]);

/** Every definition that can be seen here. The smallest part of the code wins. */
export function findInScope(file: SourceFile, name: string, from: Node, wantsType: boolean): Definition[] {
  const visible = findNames(file, name).flatMap((node) => {
    const binding = bindingOf(node);
    if (!binding?.scope || !isInside(from, binding.scope)) return [];
    const { type } = node.parent!;
    const isLabel = type === "labeled_statement";
    if (isLabel !== (from.type === "statement_identifier")) return [];
    const fits = wantsType ? alsoTypes.has(type) : !typesOnly.has(type);
    return fits ? [{ file, node, kind: binding.kind, scope: binding.scope }] : [];
  });
  const size = ({ scope }: { scope: Node }) => scope.endIndex - scope.startIndex;
  const smallest = Math.min(...visible.map(size));
  return visible.filter((found) => size(found) === smallest);
}

/** Without an import or export, a file shares its names with other files. */
export function isModuleFile({ root }: SourceFile): boolean {
  return root.namedChildren.some((child) => child?.type === "import_statement" || child?.type === "export_statement");
}
