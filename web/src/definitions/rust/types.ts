/**
 * Works out what a value in Rust is, to know where `value.name` is made.
 * When it isn't sure the type is unknown, because a wrong answer is worse than a list.
 */

import type { Node } from "web-tree-sitter";
import { closestFirst, findNames } from "../project.ts";
import type { Project, SourceFile } from "../project.ts";
import { onceEach } from "../once.ts";
import { childrenOf, isDefinition, isOutside, isSameNode, keyOf, parentOfType } from "../syntax.ts";
import type { Definition, Target } from "../syntax.ts";
import { baseType, membersInItem, outermostPattern } from "./bindings.ts";
import { asTargets, readModules } from "./modules.ts";
import type { Place } from "./modules.ts";
import { derivedTraits, givesElement, givesInside, isStandardMethod, lists, maps, maybes, pointers, sameList, sameValue, takesElement } from "./library.ts";

export type Type =
  | { is: "item"; file: SourceFile; node: Node }
  | { is: "function"; file: SourceFile; node: Node; self?: Type }
  | { is: "variant"; file: SourceFile; node: Node }
  | { is: "list" | "map"; of: Type | undefined }
  | { is: "maybe"; of: Type | undefined; problem?: Type }
  | { is: "tuple"; of: (Type | undefined)[] }
  | { is: "outside"; from: string; mayHoldOwn?: boolean };

const standard: Type = { is: "outside", from: "std" };
const mostFiles = 200;
const literals = /_literal$/;

/** The questions about types. Every answer is remembered. */
export function readTypes(project: Project) {
  const once = onceEach(project);
  const modules = readModules(project, findAssociated);
  const { resolvePath } = modules;

  /** Where a function or constant of a type is made. */
  async function findAssociated(owner: Definition, name: string): Promise<Target[]> {
    return (await once(`member ${keyOf(owner)} ${name}`, () => findAssociatedNow(owner, name))) ?? [];
  }

  /** Looks in every `impl` of the type, in its traits, and in what `derive` makes. */
  async function findAssociatedNow(owner: Definition, name: string): Promise<Target[]> {
    const item = owner.node.parent!;
    if (item.type === "type_item") {
      const type = await interpret(owner.file, item.childForFieldName("type"));
      return membersOf(type, name);
    }
    if (item.type === "type_parameter") return findInBounds(owner, item, name);
    if (item.type === "trait_item") {
      const own = membersInItem(owner.file, item, name);
      return own.length > 0 ? own : findInTraits(owner.file, item.childForFieldName("bounds"), name);
    }
    const files = await filesWith(name, owner.file.path);
    const own: Target[] = [];
    const ofTraits: { file: SourceFile; node: Node; trait: Node }[] = [];
    for (const file of files) {
      for (const node of findNames(file, name)) {
        const member = node.parent!;
        const holder = member.parent?.parent;
        if (member.parent?.type !== "declaration_list" || !isSameNode(member.childForFieldName("name"), node)) continue;
        if (holder?.type === "trait_item") ofTraits.push({ file, node, trait: holder });
        if (holder?.type === "impl_item" && (await isAbout(file, holder, owner))) {
          own.push({ file, node, kind: member.type === "function_item" ? "method" : "variable" });
        }
      }
    }
    const derived = findDerived(item, name);
    if (own.length > 0) return derived ? [...own, { file: owner.file, node: derived, kind: "type" }] : own;
    for (const { file, node, trait } of ofTraits) {
      if (await hasTrait(owner, trait.childForFieldName("name")!.text)) own.push({ file, node, kind: "method" });
    }
    if (own.length > 0 || (ofTraits.length > 0 && !derived)) return own;
    if (derived) return [{ file: owner.file, node: derived, kind: "type" }];
    return isStandardMethod(name) ? [{ outside: "std" }] : [];
  }

  /** The files with this word, the closest ones first. */
  async function filesWith(name: string, near: string): Promise<SourceFile[]> {
    const paths = closestFirst(await project.findWord(name, near), near).slice(0, mostFiles);
    await project.readTexts(paths);
    const files = await Promise.all(paths.map((path) => project.open(path)));
    return files.filter((file) => file !== undefined);
  }

  /** Says if an `impl` is for this type, and not for another one with the same name. */
  async function isAbout(file: SourceFile, impl: Node, owner: Definition): Promise<boolean> {
    const type = baseType(impl.childForFieldName("type"));
    if (type?.text.split("::").at(-1) !== owner.node.text) return false;
    const targets = asTargets(await resolvePath(file, type, "type"));
    return targets.some((target) => keyOf(target) === keyOf(owner));
  }

  /** Says if there is an `impl` of the trait for this type. */
  async function hasTrait(owner: Definition, trait: string): Promise<boolean> {
    for (const file of await filesWith(trait, owner.file.path)) {
      for (const node of findNames(file, trait)) {
        const impl = parentOfType(node, "impl_item");
        const isTrait = impl && baseType(impl.childForFieldName("trait"))?.text.endsWith(trait);
        if (isTrait && (await isAbout(file, impl, owner))) return true;
      }
    }
    return false;
  }

  /** For a type like `T`: looks in the traits that `T` must have. */
  async function findInBounds(owner: Definition, parameter: Node, name: string): Promise<Target[]> {
    const written = [parameter.childForFieldName("bounds")];
    for (const predicate of parameter.parent!.parent!.descendantsOfType("where_predicate")) {
      if (predicate?.childForFieldName("left")?.text === owner.node.text) written.push(predicate.childForFieldName("bounds"));
    }
    for (const bounds of written) {
      const found = await findInTraits(owner.file, bounds, name);
      if (found.length > 0) return found;
    }
    return [];
  }

  /** Finds a function in one of these traits. */
  async function findInTraits(file: SourceFile, bounds: Node | null, name: string): Promise<Target[]> {
    let found: Target[] = [];
    for (const bound of childrenOf(bounds)) {
      const type = await interpret(file, bound);
      const members = type?.is === "item" ? await membersOf(type, name) : type?.is === "outside" ? [{ outside: type.from }] : [];
      if (members.some(isDefinition)) return members;
      if (members.length > 0) found = members;
    }
    return found;
  }

  /** Where a method is made on something of this type. */
  async function membersOf(type: Type | undefined, name: string): Promise<Target[]> {
    if (!type) return [];
    if (type.is !== "item") {
      return (await isInOwnTrait(name)) ? [] : [{ outside: type.is === "outside" ? type.from : "std" }];
    }
    const { file, node } = type;
    return findAssociated({ file, node: node.childForFieldName("name")!, kind: "class" }, name);
  }

  /**
   * Says if a trait in the repo has this method.
   * Such a trait can add it to types from outside, so then we aren't sure.
   */
  async function isInOwnTrait(name: string): Promise<boolean> {
    if (isStandardMethod(name)) return false;
    const files = await filesWith(name, "lib.rs");
    return files.some((file) => findNames(file, name).some((node) => {
      const holder = node.parent!.parent;
      return holder?.type === "declaration_list" && holder.parent?.type === "trait_item";
    }));
  }

  /** Where a field of a type is made. */
  function fieldOf(type: Type | undefined, name: string): Target[] {
    if (type?.is === "outside") return [{ outside: type.from }];
    return type?.is === "item" || type?.is === "variant" ? membersInItem(type.file, type.node, name) : [];
  }

  /** The type of a field. The fields of a tuple have numbers. */
  function typeOfField(type: Type | undefined, name: string): Promise<Type | undefined> {
    if (type?.is === "tuple") return Promise.resolve(type.of[Number(name)]);
    if (type?.is === "outside") return Promise.resolve(type.mayHoldOwn ? undefined : type);
    if (type?.is !== "item" && type?.is !== "variant") return Promise.resolve(undefined);
    const body = type.node.childForFieldName("body");
    if (/^\d+$/.test(name)) {
      return interpret(type.file, childrenOf(body).filter(({ type }) => type !== "visibility_modifier")[Number(name)]);
    }
    const [field] = membersInItem(type.file, type.node, name);
    return interpret(type.file, field?.node.parent!.childForFieldName("type"));
  }

  /** The type that is written in the code, like `Vec<Order>`. */
  async function interpret(file: SourceFile, node: Node | null | undefined, self?: Type): Promise<Type | undefined> {
    return node ? once(`type ${file.path} ${node.id} ${self ? nameOfType(self) : ""}`, () => interpretNow(file, node, self)) : undefined;
  }

  /** Reads each way to write a type. A `Box` or an `Arc` counts as what is in it. */
  async function interpretNow(file: SourceFile, node: Node, self?: Type): Promise<Type | undefined> {
    const field = (name: string) => node.childForFieldName(name);
    switch (node.type) {
      case "primitive_type":
      case "unit_type":
      case "never_type":
        return standard;
      case "reference_type":
      case "pointer_type":
        return interpret(file, field("type"), self);
      case "dynamic_type":
      case "abstract_type":
        return interpret(file, field("trait"), self);
      case "array_type":
        return { is: "list", of: await interpret(file, field("element"), self) };
      case "tuple_type":
        return { is: "tuple", of: await Promise.all(childrenOf(node).map((child) => interpret(file, child, self))) };
      case "function_type":
        return standard;
      case "generic_type": {
        const name = field("type")!.text.split("::").at(-1)!;
        const values = childrenOf(field("type_arguments")).filter(({ type }) => type !== "lifetime");
        const own = await interpret(file, field("type"), self);
        if (own?.is !== "outside") return own;
        const [first, second] = values;
        const written = first?.type === "type_binding" ? first.childForFieldName("type") : first;
        if (pointers.test(name)) return interpret(file, written, self);
        if (lists.test(name)) return { is: "list", of: await interpret(file, written, self) };
        if (maps.test(name)) return { is: "map", of: await interpret(file, second, self) };
        if (!maybes.test(name) && !name.endsWith("Result")) {
          const given = await Promise.all(values.map((value) => interpret(file, value, self)));
          return { ...own, mayHoldOwn: given.some((one) => one?.is !== "outside") };
        }
        return { is: "maybe", of: await interpret(file, written, self), problem: await interpret(file, second, self) };
      }
      case "type_identifier":
      case "identifier":
      case "scoped_type_identifier":
      case "scoped_identifier": {
        if (node.text === "Self" && self) return self;
        return typeOfPlaces(await resolvePath(file, node, "type"));
      }
    }
    return undefined;
  }

  /** The type of what a path leads to, if that is one place. */
  async function typeOfPlaces(places: Place[]): Promise<Type | undefined> {
    const [target] = asTargets(places);
    return places.length === 1 ? typeOfTarget(target) : undefined;
  }

  /** The type of what was found. */
  async function typeOfTarget(target: Target, self?: Type): Promise<Type | undefined> {
    if (isOutside(target)) return { is: "outside", from: target.outside };
    if (!isDefinition(target)) return undefined;
    const { file, node } = target;
    const item = node.parent!;
    switch (item.type) {
      case "struct_item":
      case "enum_item":
      case "union_item":
      case "trait_item":
      case "type_parameter":
        return { is: "item", file, node: item };
      case "type_item":
        return interpret(file, item.childForFieldName("type"));
      case "enum_variant":
        return { is: "variant", file, node: item };
      case "function_item":
      case "function_signature_item":
        return { is: "function", file, node: item, self };
      case "const_item":
      case "static_item":
      case "const_parameter":
      case "field_declaration":
        return interpret(file, item.childForFieldName("type"));
    }
    return once(`definition ${file.path} ${node.id}`, () => typeOfVariable(file, node));
  }

  /** The type of a variable, from the whole pattern it is in. */
  async function typeOfVariable(file: SourceFile, node: Node): Promise<Type | undefined> {
    const pattern = outermostPattern(node);
    const holder = pattern?.parent;
    if (!pattern || !holder) return undefined;
    return typeInPattern(file, node, pattern, await typeOfHolder(file, holder, pattern));
  }

  /** The type of the value that a pattern takes apart. */
  async function typeOfHolder(file: SourceFile, holder: Node, pattern: Node): Promise<Type | undefined> {
    const written = holder.childForFieldName("type");
    if (written) return interpret(file, written);
    switch (holder.type) {
      case "let_declaration":
      case "let_condition":
        return typeOf(file, holder.childForFieldName("value"));
      case "for_expression":
        return elementOf(await typeOf(file, holder.childForFieldName("value")));
      case "match_arm":
        return typeOf(file, holder.parent!.parent!.childForFieldName("value"));
      case "closure_parameters": {
        const index = childrenOf(holder).findIndex((one) => isSameNode(one, pattern));
        return typeOfClosureParameter(file, holder.parent!, index);
      }
    }
    return undefined;
  }

  /** The type of `x` in `list.map(|x| ...)`. */
  async function typeOfClosureParameter(file: SourceFile, closure: Node, index: number): Promise<Type | undefined> {
    const call = closure.parent?.type === "arguments" ? closure.parent.parent! : undefined;
    const method = call?.childForFieldName("function");
    if (method?.type !== "field_expression") return undefined;
    const name = method.childForFieldName("field")!.text;
    const object = await typeOf(file, method.childForFieldName("value"));
    if (object?.is === "outside" || !object || !("of" in object) || object.is === "tuple") return undefined;
    if (/^(fold|try_fold)$/.test(name)) return index === 1 ? elementOf(object) : undefined;
    if (!takesElement.has(name)) return undefined;
    const isPair = /^(sort|sort_unstable|min|max)_by$/.test(name);
    if (object.is === "maybe" && /^(map_or_else|unwrap_or_else)$/.test(name)) {
      return isSameNode(childrenOf(closure.parent).at(-1), closure) ? object.of : undefined;
    }
    return index === 0 || isPair ? elementOf(object) : undefined;
  }

  /** The type of one name in a pattern like `Some((a, b))`. */
  async function typeInPattern(file: SourceFile, node: Node, outer: Node, source: Type | undefined): Promise<Type | undefined> {
    if (isSameNode(node, outer)) return source;
    const parent = node.parent!;
    const around = await typeInPattern(file, parent, outer, source);
    const parts = childrenOf(parent).filter(({ type }) => type !== "mutable_specifier");
    switch (parent.type) {
      case "tuple_pattern":
        return around?.is === "tuple" ? around.of[parts.findIndex((one) => isSameNode(one, node))] : outsideOnly(around);
      case "slice_pattern":
        return elementOf(around);
      case "tuple_struct_pattern": {
        const type = parent.childForFieldName("type")!;
        if (/^(Some|Ok)$/.test(type.text)) return around?.is === "maybe" ? around.of : outsideOnly(around);
        if (type.text === "Err") return around?.is === "maybe" ? around.problem : undefined;
        const index = parts.filter((one) => !isSameNode(one, type)).findIndex((one) => isSameNode(one, node));
        const made = await typeOfPlaces(await resolvePath(file, type, "value"));
        return made?.is === "outside" ? undefined : typeOfField(made, String(index));
      }
      case "field_pattern": {
        const struct = await interpretStruct(file, parent.parent!);
        return typeOfField(struct, parent.childForFieldName("name")!.text);
      }
      case "struct_pattern":
        return undefined;
    }
    return around;
  }

  /** The type in `Order { ... }`. */
  async function interpretStruct(file: SourceFile, node: Node): Promise<Type | undefined> {
    const type = baseType(node.childForFieldName("type") ?? node.childForFieldName("name"));
    if (type?.text === "Self") return selfType(file, node);
    return type && typeOfPlaces(await resolvePath(file, type, "type"));
  }

  /** The type of `self` here. */
  async function selfType(file: SourceFile, node: Node): Promise<Type | undefined> {
    const own = parentOfType(node, "impl_item", "trait_item");
    if (own?.type === "trait_item") return { is: "item", file, node: own };
    return own && interpret(file, own.childForFieldName("type"));
  }

  /** The type of a piece of code. */
  async function typeOf(file: SourceFile, node: Node | null | undefined): Promise<Type | undefined> {
    return node ? once(`value ${file.path} ${node.id}`, () => typeOfNow(file, node)) : undefined;
  }

  /** Has a rule for each kind of code. Without a rule the type is unknown. */
  async function typeOfNow(file: SourceFile, node: Node): Promise<Type | undefined> {
    if (literals.test(node.type)) return standard;
    const field = (name: string) => node.childForFieldName(name);
    const parts = childrenOf(node).filter(({ type }) => !/^(mutable_specifier|line_comment|label)$/.test(type));
    switch (node.type) {
      case "self":
        return selfType(file, node);
      case "identifier":
      case "scoped_identifier":
        return typeOfPlaces(await resolvePath(file, node, "value"));
      case "field_expression": {
        const object = await typeOf(file, field("value"));
        return typeOfField(object, field("field")!.text);
      }
      case "call_expression":
        return typeOfCall(file, node);
      case "struct_expression":
        return interpretStruct(file, node);
      case "try_expression": {
        const type = await typeOf(file, parts[0]);
        return type?.is === "maybe" ? type.of : outsideOnly(type);
      }
      case "reference_expression":
        return typeOf(file, field("value"));
      case "unary_expression":
      case "parenthesized_expression":
      case "await_expression":
        return typeOf(file, parts[0]);
      case "type_cast_expression":
        return interpret(file, field("type"));
      case "index_expression": {
        const type = await typeOf(file, parts[0]);
        if (parts[1]?.type === "range_expression") return type;
        return type?.is === "map" ? type.of : elementOf(type);
      }
      case "tuple_expression":
        return { is: "tuple", of: await Promise.all(parts.map((part) => typeOf(file, part))) };
      case "array_expression":
        return { is: "list", of: await typeOf(file, parts[0]) };
      case "range_expression":
        return { is: "list", of: standard };
      case "binary_expression":
        return standard;
      case "block":
        return parts.at(-1)?.type.endsWith("_statement") ? undefined : typeOf(file, parts.at(-1));
      case "if_expression":
        return (await typeOf(file, field("consequence"))) ?? typeOf(file, childrenOf(field("alternative"))[0]);
      case "match_expression":
        for (const arm of childrenOf(field("body"))) {
          const type = await typeOf(file, arm.childForFieldName("value"));
          if (type) return type;
        }
        return undefined;
    }
    return undefined;
  }

  /** What a call of a function gives back. */
  async function typeOfCall(file: SourceFile, call: Node): Promise<Type | undefined> {
    const callee = call.childForFieldName("function")!;
    const values = childrenOf(call.childForFieldName("arguments"));
    const isMacro = file.text[callee.endIndex] === "!";
    if (isMacro) return callee.text === "vec" ? { is: "list", of: await typeOf(file, values[0]) } : /^format$/.test(callee.text) ? standard : undefined;
    const made = callee.type === "generic_function" ? callee.childForFieldName("function")! : callee;
    if (made.type === "field_expression") return typeOfMethodCall(file, made, values);
    if (/(^|::)(Some|Ok)$/.test(made.text)) return { is: "maybe", of: await typeOf(file, values[0]) };
    const before = made.childForFieldName("path");
    if (before && pointers.test(baseType(before)!.text) && made.childForFieldName("name")?.text === "new") return typeOf(file, values[0]);
    const targets = asTargets(await resolvePath(file, made, "value"));
    if (targets.length !== 1) return undefined;
    const [target] = targets;
    if (isOutside(target)) return typeOfOutsideCall(file, before, values, target.outside);
    const self = before ? await interpret(file, baseType(before)) : undefined;
    return resultOf(await typeOfTarget(target, before?.text === "Self" ? await selfType(file, call) : self));
  }

  /**
   * What a function from outside gives back.
   * It is only from outside itself when everything we gave it is too.
   */
  async function typeOfOutsideCall(file: SourceFile, before: Node | null, values: Node[], from: string) {
    const owner = before && (await interpret(file, baseType(before)));
    if (owner?.is === "item") return owner;
    if (before && lists.test(baseType(before)!.text)) return { is: "list", of: undefined } as Type;
    if (before && maps.test(baseType(before)!.text)) return { is: "map", of: undefined } as Type;
    for (const value of values) if ((await typeOf(file, value))?.is !== "outside") return undefined;
    return madeBy(from);
  }

  /** What a method gives back. It knows the usual ones of lists, maps and `Option`. */
  async function typeOfMethodCall(file: SourceFile, method: Node, values: Node[]): Promise<Type | undefined> {
    const object = await typeOf(file, method.childForFieldName("value"));
    const name = method.childForFieldName("field")!.text;
    if (!object) return undefined;
    if (object.is === "item") {
      const targets = await membersOf(object, name);
      if (targets.length === 1 && isDefinition(targets[0])) return resultOf(await typeOfTarget(targets[0], object));
      return sameValue.has(name) ? object : undefined;
    }
    if (object.is === "variant" || object.is === "function" || object.is === "tuple") return sameValue.has(name) ? object : undefined;
    if (object.is === "outside") {
      if (object.mayHoldOwn || (await isInOwnTrait(name))) return undefined;
      return /^(map|and_then|unwrap_or_else|parse|into|get_or_insert_with|fold)$/.test(name) ? undefined : madeBy(object.from);
    }
    if (object.is === "maybe") {
      if (givesInside.has(name)) return object.of;
      if (name === "map") return { is: "maybe", of: await closureResult(file, values[0]) };
      if (name === "and_then") return closureResult(file, values[0]);
      if (/^(iter|into_iter)$/.test(name)) return { is: "list", of: object.of };
      if (name === "map_err") return { is: "maybe", of: object.of };
      return sameValue.has(name) || name === "filter" ? object : /^is_/.test(name) ? standard : undefined;
    }
    if (object.is === "map") {
      if (/^(get|get_mut|remove|insert)$/.test(name)) return { is: "maybe", of: object.of };
      if (/^(values|values_mut|into_values)$/.test(name)) return { is: "list", of: object.of };
      if (/^(iter|iter_mut|into_iter|drain)$/.test(name)) return { is: "list", of: { is: "tuple", of: [undefined, object.of] } };
      return sameValue.has(name) ? object : undefined;
    }
    if (sameList.has(name)) return object;
    if (givesElement.has(name)) return { is: "maybe", of: object.of };
    if (name === "enumerate") return { is: "list", of: { is: "tuple", of: [standard, object.of] } };
    if (name === "map") return { is: "list", of: await closureResult(file, values[0]) };
    if (name === "zip") return { is: "list", of: { is: "tuple", of: [object.of, elementOf(await typeOf(file, values[0]))] } };
    if (/^(filter_map|flat_map|find_map|map_while)$/.test(name)) {
      const inside = elementOf(await closureResult(file, values[0]));
      return name === "find_map" ? { is: "maybe", of: inside } : { is: "list", of: inside };
    }
    return /^(len|count|is_empty|any|all|contains|join|concat|position)$/.test(name) ? standard : undefined;
  }

  /** What a closure gives back. */
  async function closureResult(file: SourceFile, closure: Node | undefined): Promise<Type | undefined> {
    if (closure?.type === "closure_expression") return typeOf(file, closure.childForFieldName("body"));
    return closure && resultOf(await typeOf(file, closure));
  }

  /** What a function gives back, as it is written. */
  async function resultOf(type: Type | undefined): Promise<Type | undefined> {
    if (type?.is === "item") return type;
    if (type?.is === "variant") return { is: "item", file: type.file, node: parentOfType(type.node, "enum_item")! };
    if (type?.is !== "function") return undefined;
    const written = type.node.childForFieldName("return_type");
    const generic = childrenOf(type.node.childForFieldName("type_parameters")).map((one) => one.childForFieldName("name")?.text);
    const isGeneric = written?.descendantsOfType("type_identifier").some((one) => generic.includes(one?.text));
    return written && !isGeneric ? interpret(type.file, written, type.self) : undefined;
  }

  /** Where the name after a dot is made: a method when it is called, or else a field. */
  async function valueTargets(file: SourceFile, method: Node): Promise<Target[]> {
    const object = await typeOf(file, method.childForFieldName("value"));
    const name = method.childForFieldName("field")!.text;
    const caller = method.parent?.type === "generic_function" ? method.parent : method;
    const isCalled = isSameNode(caller.parent?.childForFieldName("function"), caller);
    return isCalled ? membersOf(object, name) : fieldOf(object, name);
  }

  return { modules, interpret, interpretStruct, fieldOf, valueTargets, typeOf };
}

/** The name in a `derive` that makes this method. */
function findDerived(item: Node, method: string): Node | undefined {
  const trait = derivedTraits.get(method);
  for (let before = item.previousNamedSibling; before?.type === "attribute_item"; before = before.previousNamedSibling) {
    const listed = before.text.startsWith("#[derive") ? before.descendantsOfType("identifier") : [];
    const found = listed.find((one) => one?.text === trait);
    if (found) return found;
  }
  return undefined;
}

/** What you get out of a list, a map or an `Option`. */
function elementOf(type: Type | undefined): Type | undefined {
  if (type?.is === "list" || type?.is === "maybe") return type.of;
  if (type?.is === "map") return { is: "tuple", of: [undefined, type.of] };
  return outsideOnly(type);
}

/** Keeps a type from outside, and forgets every other one. */
function outsideOnly(type: Type | undefined): Type | undefined {
  return type?.is === "outside" ? type : undefined;
}

/** Something that a crate gave us. Only for `std` do we know where it is made. */
function madeBy(from: string): Type {
  return from === "std" ? standard : { is: "outside", from: "" };
}

/** A text to remember an answer about this type by. */
function nameOfType(type: Type): string {
  return "node" in type ? `${type.file.path} ${type.node.id}` : type.is;
}

