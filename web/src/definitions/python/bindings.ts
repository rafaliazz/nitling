/** Where Python makes names, and where you can see them. */

import type { Node } from "web-tree-sitter";
import { findNames } from "../project.ts";
import type { SourceFile } from "../project.ts";
import { childrenOf, isInside, isSameNode, parentOfType } from "../syntax.ts";
import type { Binding, Definition } from "../syntax.ts";

const targetPatterns = new Set([
  "pattern_list",
  "tuple_pattern",
  "list_pattern",
  "list_splat_pattern",
  "tuple",
  "list",
  "as_pattern_target",
]);

const comprehensions = ["list_comprehension", "dictionary_comprehension", "set_comprehension", "generator_expression"];
const functions = ["function_definition", "lambda"];
const scopes = [...functions, ...comprehensions, "class_definition", "module"];

/** Says if the name is made here, what it is, and in which part of the code it counts. */
export function bindingOf(node: Node): Binding | undefined {
  if (node.type !== "identifier") return undefined;
  const parent = node.parent!;
  const isField = (name: string) => isSameNode(parent.childForFieldName(name), node);

  switch (parent.type) {
    case "function_definition":
      if (!isField("name")) return undefined;
      return { kind: isMethod(parent) ? "method" : "function", scope: scopeAround(parent, node.text) };
    case "class_definition":
      return isField("name") ? { kind: "class", scope: scopeAround(parent, node.text) } : undefined;
    case "named_expression":
      return isField("name") ? { kind: "variable", scope: scopeAround(parent, node.text, true) } : undefined;
    case "attribute":
      return isField("attribute") && isOnSelf(parent) && targetOf(parent) ? { kind: "property" } : undefined;
    case "dotted_name":
      return importBinding(node, parent) ?? captureBinding(node, parent);
    case "aliased_import":
      return isField("alias") ? { kind: "import", scope: scopeAround(parent, node.text) } : undefined;
    case "as_pattern":
      return parentOfType(parent, "case_clause") ? { kind: "variable", scope: scopeAround(parent, node.text) } : undefined;
    case "splat_pattern":
      return { kind: "variable", scope: scopeAround(parent, node.text) };
  }
  return parameterBinding(node, parent) ?? typeNameBinding(node, parent) ?? targetBinding(node);
}

/** A name that an import makes. In `import a.b` that is `a`. */
function importBinding(node: Node, name: Node): Binding | undefined {
  const statement = name.parent!;
  const isImport = statement.type === "import_statement" && isSameNode(childrenOf(name)[0], node);
  const isFrom =
    statement.type === "import_from_statement" && !isSameNode(statement.childForFieldName("module_name"), name);
  return isImport || isFrom ? { kind: "import", scope: scopeAround(statement, node.text) } : undefined;
}

/** A name that a `case` makes. */
function captureBinding(node: Node, name: Node): Binding | undefined {
  const isCapture = /^(case_pattern|keyword_pattern)$/.test(name.parent!.type) && name.namedChildCount === 1;
  return isCapture ? { kind: "variable", scope: scopeAround(name, node.text) } : undefined;
}

/** The name of a parameter. */
function parameterBinding(node: Node, parent: Node): Binding | undefined {
  const isSplat = /^(list|dictionary)_splat_pattern$/.test(parent.type);
  const direct = isSplat ? parent : node;
  const holder = direct.parent!;
  const isWithDetails = /^(default|typed|typed_default)_parameter$/.test(holder.type);
  if (isWithDetails && !isSameNode(childrenOf(holder)[0], direct)) return undefined;
  const list = isWithDetails ? holder.parent! : holder;
  return /^(lambda_)?parameters$/.test(list.type) ? { kind: "parameter", scope: list.parent! } : undefined;
}

/** The name of a type, like in `type A = int`. */
function typeNameBinding(node: Node, parent: Node): Binding | undefined {
  const own = parent.type === "generic_type" && isSameNode(childrenOf(parent)[0], node) ? parent : node;
  const alias = own.parent?.parent;
  if (alias?.type === "type_alias_statement" && isSameNode(alias.childForFieldName("left"), own.parent)) {
    return { kind: "type", scope: scopeAround(alias, node.text) };
  }
  const bound = parent.parent?.type === "constrained_type" && isSameNode(childrenOf(parent.parent)[0], parent);
  const type = bound ? parent.parent!.parent! : parent;
  const owner = type.parent?.parent;
  const isList = owner && isSameNode(owner.childForFieldName("type_parameters"), type.parent);
  return isList ? { kind: "type", scope: owner } : undefined;
}

/** A name that gets a value, for example with `=`, `for` or `with`. */
function targetBinding(node: Node): Binding | undefined {
  const holder = targetOf(node);
  if (!holder) return undefined;
  const scope = holder.type === "for_in_clause" ? holder.parent! : scopeAround(holder, node.text);
  return { kind: "variable", scope };
}

/** The statement that gives this name its value. */
export function targetOf(node: Node): Node | undefined {
  let current = node;
  while (targetPatterns.has(current.parent!.type)) current = current.parent!;
  const holder = current.parent!;
  const isTarget =
    (/^(assignment|for_statement|for_in_clause)$/.test(holder.type) &&
      isSameNode(holder.childForFieldName("left"), current)) ||
    (holder.type === "as_pattern" && current.type === "as_pattern_target");
  return isTarget ? holder : undefined;
}

/** Says if this is something on `self`, whatever the first parameter is called. */
export function isOnSelf(attribute: Node): boolean {
  const object = attribute.childForFieldName("object");
  const method = parentOfType(attribute, "function_definition");
  return object?.type === "identifier" && object.text === firstParameter(method)?.text && isMethod(method!);
}

/** The first parameter of a function. */
export function firstParameter(own: Node | undefined): Node | undefined {
  const [first] = childrenOf(own?.childForFieldName("parameters"));
  return first?.type === "typed_parameter" ? childrenOf(first)[0] : first;
}

/** Says if a function is in a class. */
export function isMethod(own: Node): boolean {
  const holder = own.parent?.type === "decorated_definition" ? own.parent.parent : own.parent;
  return holder?.parent?.type === "class_definition";
}

/** The decorators above a function, without the `@`. */
export function decoratorsOf(own: Node): string[] {
  if (own.parent?.type !== "decorated_definition") return [];
  return childrenOf(own.parent)
    .filter(({ type }) => type === "decorator")
    .map((decorator) => decorator.text.slice(1).trim());
}

/** The part of the code where the name counts. `global` and `nonlocal` move it outward. */
function scopeAround(node: Node, name: string, pastComprehensions = false): Node {
  const wanted = pastComprehensions ? scopes.filter((type) => !comprehensions.includes(type)) : scopes;
  const scope = parentOfType(node, ...wanted)!;
  if (scope.type !== "function_definition") return scope;
  const declared = declaredElsewhere(scope, name);
  if (declared === "global_statement") return parentOfType(scope, "module")!;
  return declared === "nonlocal_statement" ? scopeAround(scope, name) : scope;
}

/** Finds a `global` or `nonlocal` for this name. */
function declaredElsewhere(own: Node, name: string): string | undefined {
  const statements = own.descendantsOfType(["global_statement", "nonlocal_statement"]);
  const statement = statements.find(
    (one) =>
      childrenOf(one).some(({ text }) => text === name) && isSameNode(parentOfType(one, "function_definition"), own),
  );
  return statement?.type;
}

/** Looks from the inside out until the name is found. */
export function findInScope(file: SourceFile, name: string, from: Node): Definition[] {
  let inner: Node = from;
  let scope: Node | null = from.parent;
  let hasLeftFunction = false;
  while (scope) {
    if (scopes.includes(scope.type) && isVisibleFrom(scope, inner, hasLeftFunction)) {
      const found = bindingsIn(file, name, scope);
      const choice = choose(found, from, hasLeftFunction, scope);
      if (choice.length > 0) return choice;
      if (functions.includes(scope.type) || comprehensions.includes(scope.type)) hasLeftFunction = true;
    }
    inner = scope;
    scope = scope.parent;
  }
  return [];
}

/** A name in a class can't be seen from inside its methods. */
function isVisibleFrom(scope: Node, inner: Node, hasLeftFunction: boolean): boolean {
  if (scope.type === "module") return true;
  if (scope.type === "class_definition") {
    const isInBody = isSameNode(scope.childForFieldName("body"), inner);
    return isInBody ? !hasLeftFunction : false;
  }
  if (scope.type === "function_definition") return isSameNode(scope.childForFieldName("body"), inner);
  return true;
}

/** Every place where a part of the code makes this name. */
export function bindingsIn(file: SourceFile, name: string, scope: Node): Definition[] {
  return findNames(file, name).flatMap((node) => {
    const binding = bindingOf(node);
    return binding?.scope && isSameNode(binding.scope, scope) ? [{ file, node, kind: binding.kind }] : [];
  });
}

/** Picks the value that the name has here, or gives all of them when that isn't sure. */
function choose(found: Definition[], from: Node, hasLeftFunction: boolean, scope: Node): Definition[] {
  if (found.length < 2) return found;
  if (hasLeftFunction) return lastValue(found, scope);
  const isBefore = ({ node }: Definition) => effectStart(node) <= from.startIndex;
  const before = found.filter(isBefore);
  const last = before.at(-1);
  if (last && isInside(from, regionOf(last.node))) return [last];
  return [...before.reverse(), ...found.filter((one) => !isBefore(one))];
}

/** The last value counts, unless it is only given sometimes, like in an `if`. */
export function lastValue(found: Definition[], scope: Node): Definition[] {
  const last = found.at(-1);
  if (!last || found.length < 2) return found;
  const region = regionOf(last.node);
  const isUnconditional = isSameNode(region, scope) || isSameNode(region, scope.childForFieldName("body"));
  return isUnconditional ? [last] : [...found].reverse();
}

/** From where the new value counts: in `a = a + 1`, the second `a` is still the old one. */
function effectStart(node: Node): number {
  const holder = targetOf(node);
  if (holder?.type === "assignment") return holder.endIndex;
  if (holder?.type === "for_statement") return holder.childForFieldName("body")?.startIndex ?? holder.endIndex;
  return node.endIndex;
}

/** The block where the name surely has this value, once it got it. */
function regionOf(node: Node): Node {
  const holder = targetOf(node);
  if (holder?.type === "for_statement") return holder.childForFieldName("body") ?? holder;
  if (holder?.type === "as_pattern" && holder.parent?.type === "except_clause") return holder.parent;
  const isParameter = parentOfType(node, "parameters", "lambda_parameters", "block")?.type.endsWith("parameters");
  if (isParameter) return parentOfType(node, ...functions)!;
  const own = /^(function|class)_definition$/.test(node.parent!.type) ? node.parent! : node;
  return parentOfType(own, "block", "case_clause", "module")!;
}
