/**
 * Works out what a value in TypeScript is, to know where `value.name` is made.
 * When it isn't sure the type is unknown, because a wrong answer is worse than a list.
 */

import type { Node } from "web-tree-sitter";
import { onceEach } from "../once.ts";
import type { Project, SourceFile } from "../project.ts";
import { allOrNothing, anyOf, childOfType, childrenOf, isDefinition, isOutside, isSameNode, ownFirst, parentOfType, withoutRepeats } from "../syntax.ts";
import type { Definition, Target } from "../syntax.ts";
import { findInScope, functionAround, outermostPattern } from "./bindings.ts";
import { findExport, followImport } from "./modules.ts";
import { elementCallbacks, givesElement, givesSameList, hookResult, isBrowser, isLibraryValue, listTypes, sameAsArgument } from "./library.ts";

export type Type =
  | { is: "annotation"; file: SourceFile; node: Node }
  | { is: "members"; file: SourceFile; node: Node }
  | { is: "statics"; file: SourceFile; node: Node }
  | { is: "function"; file: SourceFile; node: Node }
  | { is: "module"; path: string }
  | { is: "list"; of: Type | undefined }
  | { is: "tuple"; of: (Type | undefined)[] }
  | { is: "promise"; of: Type | undefined }
  | { is: "map"; of: Type | undefined }
  | { is: "box"; of: Type | undefined }
  | { is: "any of"; types: Type[] }
  | { is: "outside"; from: string; mayHoldOwn?: boolean };

const language = "JavaScript";
const browser = "the browser";
const outsideLanguage: Type = { is: "outside", from: language };

const plainValues = new Set([
  "string", "template_string", "number", "regex", "true", "false", "unary_expression", "update_expression",
]);

/** The questions about types. Every answer is remembered. */
export function readTypes(project: Project) {
  const guarded = onceEach(project);

  /** Where a plain name is made, also through imports. */
  async function findName(file: SourceFile, node: Node, wantsType = false): Promise<Target[]> {
    const found = findInScope(file, node.text, node, wantsType);
    const targets: Target[] = [];
    for (const one of found) targets.push(...(await followImport(project, one, wantsType)));
    return withoutRepeats(targets);
  }

  /** Where `name` is made on something of this type. */
  async function membersOf(type: Type | undefined, name: string): Promise<Target[]> {
    if (!type) return [];
    switch (type.is) {
      case "annotation":
        return (await guarded(`written ${type.file.path} ${type.node.id} ${name}`, async () =>
          membersOf(await interpret(type.file, type.node), name),
        )) ?? [];
      case "outside":
        return [{ outside: type.from }];
      case "module":
        return findExport(project, { path: type.path }, name, false);
      case "list":
      case "tuple":
      case "promise":
      case "map":
      case "function":
        return [{ outside: language }];
      case "box":
        return [{ outside: "react" }];
      case "any of": {
        const found: Target[] = [];
        for (const one of type.types) found.push(...(await membersOf(one, name)));
        return ownFirst(found);
      }
      case "members":
      case "statics":
        return (await guarded(`${type.file.path} ${type.node.id} ${name}`, () => findMember(type, name))) ?? [];
    }
  }

  /** Looks in the class, type or object, and then in what it extends. */
  async function findMember({ is, file, node }: Type & { node: Node; file: SourceFile }, name: string) {
    const isNamed = (member: Node | null | undefined) => member?.text === name || member?.text === `"${name}"`;
    if (node.type === "internal_module" || node.type === "module") {
      const inside = childrenOf(node.childForFieldName("body"))[0];
      return inside ? findInScope(file, name, inside, false) : [];
    }
    const body = node.childForFieldName("body") ?? node;
    const found: Definition[] = [];
    for (const child of childrenOf(body)) {
      const member = child.type === "property_identifier" && node.type === "enum_declaration" ? child : nameOf(child);
      if (!isNamed(member)) continue;
      const isStatic = node.type === "enum_declaration" || child.children.some((part) => part?.type === "static");
      const isInClass = body.type === "class_body";
      if (isInClass && isStatic !== (is === "statics")) continue;
      const isMethod = child.type.includes("method");
      found.push({ file, node: member!, kind: isMethod ? "method" : child.type === "pair" ? "key" : "property" });
    }
    if (body.type === "class_body" && is === "members") found.push(...constructorFields(file, body, name));
    if (found.length > 0) return found;
    for (const parent of await parentsOf(file, node)) {
      const inherited = await membersOf(is === "statics" && parent.is === "members" ? { ...parent, is } : parent, name);
      if (inherited.length > 0) return inherited;
    }
    return [];
  }

  /** The types that this one extends, or that are spread in an object. */
  async function parentsOf(file: SourceFile, node: Node): Promise<Type[]> {
    const parents: Type[] = [];
    for (const child of childrenOf(node)) {
      if (child.type === "extends_type_clause") {
        parents.push(...childrenOf(child).map((node): Type => ({ is: "annotation", file, node })));
      }
      if (child.type === "class_heritage") {
        const clause = childOfType(child, "extends_clause");
        const value = clause ? clause.childForFieldName("value") : childrenOf(child)[0];
        const type = value && (await typeOf(file, value));
        if (type) parents.push(type.is === "statics" ? { ...type, is: "members" } : type);
      }
      if (child.type === "spread_element") {
        const type = await typeOf(file, childrenOf(child)[0]);
        if (type) parents.push(type);
      }
    }
    return parents;
  }

  /** The type that is written in the code, like `Order[]`. */
  async function interpret(file: SourceFile, node: Node | null | undefined): Promise<Type | undefined> {
    return node ? guarded(`type ${file.path} ${node.id}`, () => interpretNow(file, node)) : undefined;
  }

  /** Reads each way to write a type. `any` and `unknown` tell us nothing. */
  async function interpretNow(file: SourceFile, node: Node): Promise<Type | undefined> {
    const first = childrenOf(node)[0];
    switch (node.type) {
      case "type_annotation":
      case "parenthesized_type":
      case "readonly_type":
      case "optional_type":
      case "rest_type":
        return interpret(file, first);
      case "predefined_type":
        return /^(any|unknown)$/.test(node.text) ? undefined : outsideLanguage;
      case "literal_type":
      case "template_literal_type":
      case "index_type_query":
      case "type_predicate_annotation":
      case "asserts_annotation":
        return outsideLanguage;
      case "object_type":
        return { is: "members", file, node };
      case "function_type":
        return { is: "function", file, node };
      case "array_type":
        return { is: "list", of: annotation(file, first) };
      case "tuple_type":
        return { is: "tuple", of: childrenOf(node).map((child) => annotation(file, child)) };
      case "union_type":
      case "intersection_type":
        return anyOf(await Promise.all(childrenOf(node).filter(isValueType).map((child) => interpret(file, child))));
      case "type_identifier":
        return interpretName(file, node);
      case "nested_type_identifier": {
        const targets = await resolveNested(file, node.childForFieldName("name")!);
        return targets.length === 1 ? instanceOf(targets[0]) : undefined;
      }
      case "generic_type":
        return interpretGeneric(file, node);
      case "lookup_type":
        return interpretLookup(file, node);
      case "type_query":
        return first && typeOf(file, first);
    }
    return undefined;
  }

  /** Reads the name of a type. */
  async function interpretName(file: SourceFile, node: Node): Promise<Type | undefined> {
    const targets = await findName(file, node, true);
    if (targets.length === 0) return { is: "outside", from: nameOfGlobal(node.text) };
    return targets.length === 1 ? instanceOf(targets[0]) : anyOf(targets.map(instanceOf));
  }

  /** From a definition to a value of that type. */
  function instanceOf(target: Target): Type | undefined {
    if (isOutside(target)) return { is: "outside", from: target.outside };
    if (!isDefinition(target)) return { is: "module", path: target.path };
    const { file, node } = target;
    const declaration = node.parent!;
    if (declaration.type === "type_alias_declaration") return annotation(file, declaration.childForFieldName("value"));
    if (declaration.type === "type_parameter") return annotation(file, childrenOf(childOfType(declaration, "constraint"))[0]);
    if (declaration.type === "enum_declaration") return outsideLanguage;
    return { is: "members", file, node: declaration };
  }

  /**
   * Reads a type with others inside it, like `Map<string, Order>`.
   * A type from outside can give our own type back, and `mayHoldOwn` says so.
   */
  async function interpretGeneric(file: SourceFile, node: Node): Promise<Type | undefined> {
    const name = node.childForFieldName("name")!;
    const values = childrenOf(node.childForFieldName("type_arguments"));
    const inner = annotation(file, values[0]);
    const targets = name.type === "type_identifier" ? await findName(file, name, true) : [];
    if (targets.length > 0 && !targets.some(isOutside)) return interpret(file, name);
    if (listTypes.has(name.text)) return { is: "list", of: inner };
    if (/^(ReadonlyMap|Map|WeakMap|Record)$/.test(name.text)) return { is: "map", of: annotation(file, values[1]) };
    if (/^(Promise|PromiseLike)$/.test(name.text)) return { is: "promise", of: inner };
    if (/^(Ref|RefObject|MutableRefObject)$/.test(name.text)) return { is: "box", of: inner };
    if (sameAsArgument.has(name.text)) return interpret(file, values[0]);
    if (name.text === "Awaited") return awaited(await interpret(file, values[0]));
    if (name.text === "ReturnType") return resultOf(await interpret(file, values[0]));
    const type = await interpret(file, name);
    if (type?.is !== "outside") return type;
    const given = await Promise.all(values.map((value) => interpret(file, value)));
    return { ...type, mayHoldOwn: given.some((one) => one?.is !== "outside") };
  }

  /** Reads a type like `Order["price"]`. */
  async function interpretLookup(file: SourceFile, node: Node): Promise<Type | undefined> {
    const [object, index] = childrenOf(node);
    const type = await interpret(file, object);
    const name = childOfType(childOfType(index, "string"), "string_fragment")?.text;
    if (!name) return type?.is === "map" ? type.of : elementOf(type);
    return typeOfAll(await membersOf(type, name));
  }

  /** Finds a name after a dot in a type, like `React.Node`. */
  async function resolveNested(file: SourceFile, node: Node): Promise<Target[]> {
    const left = node.parent!.childForFieldName("module") ?? node.parent!.childForFieldName("object");
    if (!left) return [];
    const isDeeper = left.type.startsWith("nested");
    const targets = isDeeper ? await resolveNested(file, childrenOf(left).at(-1)!) : await findName(file, left, true);
    if (targets.length === 0 && !isDeeper) return [{ outside: nameOfGlobal(left.text) }];
    const found: Target[] = [];
    for (const target of targets) {
      if (isOutside(target)) found.push(target);
      else if (!isDefinition(target)) found.push(...(await findExport(project, target, node.text, true)));
      else {
        const inside = childrenOf(target.node.parent!.childForFieldName("body"))[0];
        const isType = node.type === "type_identifier";
        if (inside) found.push(...findInScope(target.file, node.text, inside, isType));
      }
    }
    return withoutRepeats(found);
  }

  /** The type of a piece of code. */
  async function typeOf(file: SourceFile, node: Node | null | undefined): Promise<Type | undefined> {
    return node ? guarded(`value ${file.path} ${node.id}`, () => typeOfNow(file, node)) : undefined;
  }

  /** Has a rule for each kind of code. Without a rule the type is unknown. */
  async function typeOfNow(file: SourceFile, node: Node): Promise<Type | undefined> {
    if (plainValues.has(node.type)) return outsideLanguage;
    const field = (name: string) => node.childForFieldName(name);
    const first = childrenOf(node)[0];
    switch (node.type) {
      case "identifier":
      case "shorthand_property_identifier": {
        const targets = await findName(file, node);
        if (targets.length > 0) return typeOfAll(targets);
        return isLibraryValue(node.text) ? { is: "outside", from: nameOfGlobal(node.text) } : undefined;
      }
      case "this": {
        const owner = parentOfType(node, "class_declaration", "class", "abstract_class_declaration", "object");
        return owner && { is: "members", file, node: owner };
      }
      case "super": {
        const owner = parentOfType(node, "class_declaration", "class", "abstract_class_declaration");
        return owner && anyOf(await parentsOf(file, owner));
      }
      case "member_expression":
        return typeOfMember(file, node);
      case "subscript_expression": {
        const object = await typeOf(file, field("object"));
        const index = field("index");
        const whole = object?.is === "annotation" ? await interpret(object.file, object.node) : object;
        if (whole?.is === "tuple" && index?.type === "number") return whole.of[Number(index.text)];
        return whole?.is === "map" ? whole.of : elementOf(whole);
      }
      case "call_expression":
        return typeOfCall(file, node);
      case "new_expression": {
        const maker = field("constructor");
        const values = childrenOf(field("type_arguments"));
        if (/^(Weak)?Map$/.test(maker?.text ?? "")) return { is: "map", of: annotation(file, values[1]) };
        if (maker?.text === "Set") return { is: "list", of: annotation(file, values[0]) };
        const type = await typeOf(file, maker);
        return type?.is === "statics" ? { ...type, is: "members" } : type?.is === "outside" ? type : undefined;
      }
      case "await_expression":
        return awaited(await whole(await typeOf(file, first)));
      case "non_null_expression":
        return typeOf(file, first.type === "unary_expression" ? first.childForFieldName("argument") : first);
      case "parenthesized_expression":
        return typeOf(file, first);
      case "sequence_expression":
        return typeOf(file, childrenOf(node).at(-1));
      case "as_expression":
      case "satisfies_expression": {
        const asked = childrenOf(node)[1];
        return asked ? annotation(file, asked) : typeOf(file, first);
      }
      case "ternary_expression":
        return anyOf([await typeOf(file, field("consequence")), await typeOf(file, field("alternative"))]);
      case "binary_expression": {
        const operator = field("operator")?.text ?? "";
        if (operator === "&&") return typeOf(file, field("right"));
        if (operator !== "??" && operator !== "||") return outsideLanguage;
        return anyOf([await typeOf(file, field("left")), await typeOf(file, field("right"))]);
      }
      case "assignment_expression":
        return typeOf(file, field("right"));
      case "array": {
        if (first?.type === "spread_element") return { is: "list", of: elementOf(await typeOf(file, childrenOf(first)[0])) };
        return { is: "list", of: await typeOf(file, first) };
      }
      case "object":
        return { is: "members", file, node };
      case "arrow_function":
      case "function_expression":
        return { is: "function", file, node };
      case "class":
        return { is: "statics", file, node };
    }
    return undefined;
  }

  /** The type of `object.name`. */
  async function typeOfMember(file: SourceFile, node: Node): Promise<Type | undefined> {
    const object = await whole(await typeOf(file, node.childForFieldName("object")));
    const name = node.childForFieldName("property")!.text;
    if (object?.is === "box" && name === "current") return object.of;
    if (object?.is === "outside" && object.mayHoldOwn) return undefined;
    return typeOfAll(await membersOf(object, name));
  }

  /** Reads a written type now. Until then it is only a place in the code. */
  async function whole(type: Type | undefined): Promise<Type | undefined> {
    return type?.is === "annotation" ? interpret(type.file, type.node) : type;
  }

  /** The type of a name that can be made in more places. */
  async function typeOfAll(targets: Target[]): Promise<Type | undefined> {
    const types: (Type | undefined)[] = [];
    for (const target of targets) types.push(await typeOfTarget(target));
    return allOrNothing(types);
  }

  /** The type of what was found. */
  async function typeOfTarget(target: Target): Promise<Type | undefined> {
    if (isOutside(target)) return { is: "outside", from: target.outside };
    if (!isDefinition(target)) return { is: "module", path: target.path };
    const { file, node } = target;
    return guarded(`definition ${file.path} ${node.id}`, () => typeOfDefinition(file, node));
  }

  /** The type where a name is made: a class, a function, a parameter or a value. */
  async function typeOfDefinition(file: SourceFile, node: Node): Promise<Type | undefined> {
    const outer = outermostPattern(node);
    const parent = outer?.parent;
    if (!parent) return undefined;
    if (!isSameNode(outer, node)) return typeInPattern(file, node, await typeOfPattern(file, outer));
    if (/^(enum_assignment|enum_body)$/.test(parent.type)) return outsideLanguage;
    if (/(class_declaration|enum_declaration|internal_module|^class|^module)$/.test(parent.type)) {
      return { is: "statics", file, node: parent };
    }
    if (/^(function|method|generator_function|abstract_method)_|^generator_function$/.test(parent.type)) {
      const isGetter = parent.children.some((child) => child?.type === "get");
      const type: Type = { is: "function", file, node: parent };
      return isGetter ? resultOf(type) : type;
    }
    if (parent.type === "pair") return typeOf(file, parent.childForFieldName("value"));
    return typeOfPattern(file, node);
  }

  /** The type of what a variable or a parameter gets. */
  async function typeOfPattern(file: SourceFile, pattern: Node): Promise<Type | undefined> {
    const parent = pattern.parent!;
    const field = (name: string) => parent.childForFieldName(name);
    const written = annotation(file, field("type"));
    if (written) return written;
    if (parent.type === "for_in_statement") {
      return field("operator")?.text === "of" ? elementOf(await typeOf(file, field("right"))) : outsideLanguage;
    }
    if (pattern.type === "shorthand_property_identifier") return typeOf(file, pattern);
    if (field("value")) return typeOf(file, field("value"));
    const around = parent.type === "arrow_function" ? parent : parent.parent?.parent;
    const isParameter = parent.type === "arrow_function" || parent.parent?.type === "formal_parameters";
    if (!isParameter || !around || !/^(arrow_function|function_expression)$/.test(around.type)) return undefined;
    const index = parent.type === "arrow_function" ? 0 : childrenOf(parent.parent).findIndex((one) => isSameNode(one, parent));
    return parameterFromUse(file, around, index);
  }

  /**
   * The type of a parameter without a written type, from where the function is used.
   * In `orders.map((order) => ...)`, `order` is one of the `orders`.
   */
  async function parameterFromUse(file: SourceFile, own: Node, index: number): Promise<Type | undefined> {
    const call = own.parent?.type === "arguments" ? own.parent.parent : undefined;
    const callee = call?.childForFieldName("function");
    if (callee?.type === "member_expression") {
      const object = await whole(await typeOf(file, callee.childForFieldName("object")));
      const name = callee.childForFieldName("property")!.text;
      const isList = object?.is === "list" || object?.is === "tuple";
      if (isList && elementCallbacks.has(name)) {
        if (/^reduce/.test(name)) return index === 1 ? elementOf(object) : typeOf(file, childrenOf(own.parent)[1]);
        return index < (/[sS]ort/.test(name) ? 2 : 1) ? elementOf(object) : outsideLanguage;
      }
      if (object?.is === "map" && name === "forEach") return index === 0 ? object.of : outsideLanguage;
      if (object?.is === "promise" && name === "then") return object.of;
    }
    const expected = await whole(await expectedType(file, own));
    return expected?.is === "function" ? parameterOf(expected, index) : undefined;
  }

  /** The written type of one parameter. */
  function parameterOf({ file, node }: Type & { is: "function" }, index: number): Type | undefined {
    const parameter = childrenOf(node.childForFieldName("parameters")).filter(({ type }) => type !== "comment")[index];
    return annotation(file, parameter?.childForFieldName("type"));
  }

  /** The type of one name in a pattern like `{ a: [b] }`. */
  async function typeInPattern(file: SourceFile, node: Node, source: Type | undefined): Promise<Type | undefined> {
    const parent = node.parent!;
    if (parent.type === "rest_pattern") return undefined;
    const around = parent.type === "object_pattern" || parent.type === "array_pattern" ? node : parent;
    const container = around.parent!;
    const inner = /_pattern$/.test(container.type) && !isSameNode(outermostPattern(container), container)
      ? await typeInPattern(file, container, source)
      : source;
    if (container.type === "array_pattern") {
      const type = await whole(inner);
      return type?.is === "tuple" ? type.of[childrenOf(container).findIndex((one) => isSameNode(one, around))] : elementOf(type);
    }
    if (container.type !== "object_pattern") return typeInPattern(file, container, source);
    const outer = await whole(inner);
    if (outer?.is === "outside" && outer.mayHoldOwn) return undefined;
    const key = around.childForFieldName("key") ?? around.childForFieldName("left") ?? around;
    return typeOfAll(await membersOf(outer, key.text));
  }

  /** What a call gives back. It knows the usual React hooks. */
  async function typeOfCall(file: SourceFile, call: Node): Promise<Type | undefined> {
    const callee = call.childForFieldName("function")!;
    const values = childrenOf(call.childForFieldName("arguments"));
    if (callee.type === "member_expression") {
      const object = await whole(await typeOf(file, callee.childForFieldName("object")));
      const known = await callOnLibraryType(file, object, callee.childForFieldName("property")!.text, values);
      if (known) return known;
    }
    const type = await whole(await typeOf(file, callee));
    if (type?.is === "outside") {
      if (isBrowser(callee.text) || callee.text.startsWith("Math.")) return type;
      const hook = hookResult(callee.text.replace(/^React\./, ""));
      const written = annotation(file, childrenOf(call.childForFieldName("type_arguments"))[0]);
      const start = written ?? (hook && (await typeOf(file, values[0])));
      const made = start?.is === "function" && !written ? await resultOf(start) : start;
      if (hook === "result") return made;
      if (hook === "callback") return start;
      if (hook === "box") return { is: "box", of: start };
      if (hook === "state") return { is: "tuple", of: [made, undefined] };
      return undefined;
    }
    if (type?.is === "function" && usesOwnTypes(type.node)) {
      const returned = type.node.childForFieldName("return_type")!.text;
      const parameters = childrenOf(type.node.childForFieldName("parameters"));
      const same = parameters.findIndex((one) => one.childForFieldName("type")?.text === returned);
      return typeOf(file, values[same]);
    }
    return resultOf(type);
  }

  /** What the usual methods of a list give back. */
  async function callOnLibraryType(file: SourceFile, object: Type | undefined, name: string, values: Node[]) {
    if (object?.is === "list" || object?.is === "tuple") {
      if (givesSameList.has(name)) return { is: "list", of: elementOf(object) } as Type;
      if (givesElement.has(name)) return elementOf(object);
      if (name === "entries") return { is: "list", of: { is: "tuple", of: [outsideLanguage, elementOf(object)] } } as Type;
      if (name === "map" || name === "flatMap") {
        const made = await whole(await resultOf(await typeOf(file, values[0])));
        return { is: "list", of: name === "map" ? made : made?.is === "list" ? made.of : undefined } as Type;
      }
      return elementCallbacks.has(name) && name.startsWith("reduce") ? undefined : outsideLanguage;
    }
    return undefined;
  }

  /** What a function gives back: the written type, or else what its `return`s say. */
  async function resultOf(type: Type | undefined): Promise<Type | undefined> {
    const called = await whole(type);
    if (called?.is === "any of") return anyOf(await Promise.all(called.types.map(resultOf)));
    if (called?.is !== "function") return undefined;
    const { file, node } = called;
    if (usesOwnTypes(node)) return undefined;
    const written = annotation(file, node.childForFieldName("return_type"));
    if (written) return written;
    return guarded(`result ${file.path} ${node.id}`, async () => {
      const body = node.childForFieldName("body");
      const isAsync = node.children.some((child) => child?.type === "async");
      const found =
        body?.type === "statement_block"
          ? anyOf(await Promise.all(returnsOf(node, body).map((value) => typeOf(file, value))))
          : await typeOf(file, body);
      return isAsync ? ({ is: "promise", of: awaited(await whole(found)) } as Type) : found;
    });
  }

  /** The type that something must have at this place in the code. */
  async function expectedType(file: SourceFile, node: Node): Promise<Type | undefined> {
    return guarded(`expected ${file.path} ${node.id}`, () => expectedNow(file, node));
  }

  /** Reads it from the code around it: a written type, a parameter or a prop. */
  async function expectedNow(file: SourceFile, node: Node): Promise<Type | undefined> {
    const parent = node.parent!;
    const field = (name: string) => parent.childForFieldName(name);
    switch (parent.type) {
      case "variable_declarator":
      case "public_field_definition":
      case "required_parameter":
        return annotation(file, field("type"));
      case "satisfies_expression":
      case "as_expression":
        return annotation(file, childrenOf(parent)[1]);
      case "parenthesized_expression":
      case "ternary_expression":
        return expectedType(file, parent);
      case "binary_expression":
        return /^(\?\?|\|\||&&)$/.test(field("operator")?.text ?? "") ? expectedType(file, parent) : undefined;
      case "assignment_expression":
        return typeOf(file, field("left"));
      case "array":
        return elementOf(await whole(await expectedType(file, parent)));
      case "pair": {
        const object = await expectedType(file, parent.parent!);
        return typeOfAll(await membersOf(object, field("key")!.text));
      }
      case "return_statement":
        return expectedResult(file, functionAround(parent));
      case "arrow_function":
        return expectedResult(file, parent);
      case "jsx_expression":
        return parent.parent?.type === "jsx_attribute" ? attributeType(file, parent.parent) : undefined;
      case "arguments": {
        const call = parent.parent!;
        const index = childrenOf(parent).findIndex((one) => isSameNode(one, node));
        const type = await whole(await typeOf(file, call.childForFieldName("function")));
        if (type?.is === "outside") return type.from === browser ? type : undefined;
        return type?.is === "function" ? parameterOf(type, index) : undefined;
      }
    }
    return undefined;
  }

  /** The type that a function must give back. */
  async function expectedResult(file: SourceFile, own: Node): Promise<Type | undefined> {
    const written = annotation(file, own.childForFieldName("return_type"));
    const expected = written ?? (await resultOf(await expectedFunction(file, own)));
    const isAsync = own.children.some((child) => child?.type === "async");
    return isAsync ? awaited(await whole(expected)) : expected;
  }

  /** The written type of the function that is expected here. */
  async function expectedFunction(file: SourceFile, own: Node): Promise<Type | undefined> {
    const isValue = own.type === "arrow_function" || own.type === "function_expression";
    const type = isValue ? await whole(await expectedType(file, own)) : undefined;
    const isWritten = type?.is === "function" && type.node.childForFieldName("return_type");
    return isWritten ? type : undefined;
  }

  /** The type of a prop. */
  async function attributeType(file: SourceFile, attribute: Node): Promise<Type | undefined> {
    return typeOfAll(await findAttribute(file, attribute));
  }

  /** Where a prop is made, for `name` in `<Part name={1} />`. */
  async function findAttribute(file: SourceFile, attribute: Node): Promise<Target[]> {
    const name = childrenOf(attribute)[0];
    const component = attribute.parent!.childForFieldName("name");
    if (!component || !name) return [];
    if (/^[a-z]/.test(component.text) && component.type === "identifier") return [{ outside: "HTML" }];
    if (name.text === "key" || name.text === "ref") return [{ outside: "react" }];
    const type = await whole(await typeOf(file, component));
    if (type?.is === "outside") return [{ outside: type.from }];
    return type?.is === "function" ? membersOf(parameterOf(type, 0), name.text) : [];
  }

  /** Where a key of an object is made, in the type that the object must have. */
  async function findKey(file: SourceFile, object: Node, name: string): Promise<Target[]> {
    return membersOf(await expectedType(file, object), name);
  }

  return { typeOf, membersOf, findName, findKey, findAttribute, resolveNested, typeOfPattern, typeInPattern };
}

/** A written type that isn't read yet. */
function annotation(file: SourceFile, node: Node | null | undefined): Type | undefined {
  return node ? { is: "annotation", file, node } : undefined;
}

/** What you get out of a list or a map. */
function elementOf(type: Type | undefined): Type | undefined {
  if (type?.is === "list") return type.of;
  if (type?.is === "map") return { is: "tuple", of: [undefined, type.of] };
  if (type?.is === "tuple") return anyOf(type.of);
  return type?.is === "outside" && type.from === language ? type : undefined;
}

/** What a promise gives. */
function awaited(type: Type | undefined): Type | undefined {
  return type?.is === "promise" ? type.of : type;
}

/** Leaves `null` and `undefined` out, because they have no members. */
function isValueType(node: Node): boolean {
  return !/^(undefined|null)$/.test(node.text);
}

/** The name of a member. */
function nameOf(member: Node): Node | undefined {
  if (member.type === "shorthand_property_identifier") return member;
  return member.childForFieldName("name") ?? member.childForFieldName("key") ?? member.childForFieldName("property") ?? undefined;
}

/** Fields that are made in the constructor, like `constructor(private a: A)`. */
function constructorFields(file: SourceFile, body: Node, name: string): Definition[] {
  const maker = childrenOf(body).find((child) => child.childForFieldName("name")?.text === "constructor");
  return childrenOf(maker?.childForFieldName("parameters")).flatMap((parameter) => {
    const node = parameter.childForFieldName("pattern");
    const isField = childOfType(parameter, "accessibility_modifier") !== undefined;
    return node && isField && node.text === name ? [{ file, node, kind: "property" as const }] : [];
  });
}

/** What a function returns, without the functions inside it. */
function returnsOf(own: Node, body: Node): Node[] {
  return body.descendantsOfType("return_statement").flatMap((statement) => {
    const value = statement && childrenOf(statement)[0];
    const isOwn = statement && isSameNode(functionAround(statement), own);
    return value && isOwn && !/^(null|undefined)$/.test(value.text) ? [value] : [];
  });
}

/** Says if the result depends on a type parameter, like `T`. */
function usesOwnTypes(own: Node): boolean {
  const generic = childrenOf(own.childForFieldName("type_parameters")).map((one) => one.childForFieldName("name")?.text);
  const returned = own.childForFieldName("return_type");
  return generic.length > 0 && (returned?.descendantsOfType("type_identifier") ?? []).some((one) => generic.includes(one?.text));
}

/** Where a name that nobody made comes from, in words. */
export function nameOfGlobal(name: string): string {
  if (/^(React|JSX)$/.test(name)) return "react";
  return isBrowser(name) ? browser : language;
}
