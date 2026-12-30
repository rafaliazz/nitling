/**
 * Works out what a value in Python is, to know where `value.name` is made.
 * When it isn't sure the type is unknown, because a wrong answer is worse than a list.
 */

import type { Node } from "web-tree-sitter";
import { onceEach } from "../once.ts";
import type { Project, SourceFile } from "../project.ts";
import { allOrNothing, anyOf, childOfType, childrenOf, isDefinition, isOutside, isSameNode, ownFirst, parentOfType, withoutRepeats } from "../syntax.ts";
import type { Definition, Target } from "../syntax.ts";
import { bindingsIn, decoratorsOf, findInScope, firstParameter, isMethod, isOnSelf, lastValue, targetOf } from "./bindings.ts";
import { findNames } from "../project.ts";
import { findInModule, followImport, moduleOf } from "./modules.ts";
import type { Module } from "./modules.ts";
import { builtIns, listTypes, mapTypes, plainCalls, pythonItself, sameAsArgument } from "./library.ts";

export type Type =
  | { is: "instance" | "class" | "function"; file: SourceFile; node: Node }
  | { is: "module"; module: Module }
  | { is: "list" | "map" | "context"; of: Type | undefined }
  | { is: "any of"; types: Type[] }
  | { is: "outside"; from: string; isPlain?: boolean; mayHoldOwn?: boolean };

const plain: Type = { is: "outside", from: pythonItself, isPlain: true };
const plainValues = new Set([
  "string", "concatenated_string", "integer", "float", "true", "false", "comparison_operator", "not_operator",
]);

/** The questions about types. Every answer is remembered. */
export function readTypes(project: Project) {
  const guarded = onceEach(project);

  /** Where a plain name is made: in the file, in an import, or in Python itself. */
  async function findName(file: SourceFile, name: string, from: Node): Promise<Target[]> {
    const targets: Target[] = [];
    for (const one of findInScope(file, name, from)) targets.push(...(await followImport(project, one)));
    if (targets.length > 0 || findInScope(file, name, from).length > 0) return withoutRepeats(targets);
    const passedOn = await findInModule(project, moduleOf(file.path), name);
    if (passedOn.some((one) => !isOutside(one))) return passedOn;
    return builtIns.has(name) ? [{ outside: pythonItself }] : passedOn;
  }

  /** Where `name` is made on something of this type. */
  async function membersOf(type: Type | undefined, name: string): Promise<Target[]> {
    if (!type) return [];
    switch (type.is) {
      case "outside":
        return [{ outside: type.from }];
      case "list":
      case "map":
      case "context":
        return [{ outside: pythonItself }];
      case "module":
        return findInModule(project, type.module, name);
      case "function":
        return name.startsWith("__") ? [{ outside: pythonItself }] : [];
      case "any of": {
        const found: Target[] = [];
        for (const one of type.types) found.push(...(await membersOf(one, name)));
        return ownFirst(found);
      }
      default:
        return (await guarded(`member ${type.file.path} ${type.node.id} ${name}`, () => findMember(type, name))) ?? [];
    }
  }

  /** Looks in the class, and then in the classes it is based on. */
  async function findMember({ file, node }: Type & { node: Node; file: SourceFile }, name: string): Promise<Target[]> {
    const own = ownMembers(file, node, name);
    if (own.length > 0) {
      const targets: Target[] = [];
      for (const one of own) targets.push(...(await followImport(project, one)));
      return targets;
    }
    let outside: Target[] = /^__\w+__$/.test(name) ? [{ outside: pythonItself }] : [];
    for (const parent of await parentsOf(file, node)) {
      if (!parent) return [];
      const inherited = await membersOf(parent, name);
      if (inherited.some((one) => !isOutside(one))) return inherited;
      if (inherited.length > 0) outside = inherited;
    }
    return outside;
  }

  /** The classes that a class is based on. */
  async function parentsOf(file: SourceFile, own: Node): Promise<(Type | undefined)[]> {
    const written = childrenOf(own.childForFieldName("superclasses")).filter(({ type, text }) => {
      return type !== "keyword_argument" && text !== "object";
    });
    const parents: (Type | undefined)[] = [];
    for (const one of written) {
      parents.push(await typeOf(file, one.type === "subscript" ? one.childForFieldName("value") : one));
    }
    return parents;
  }

  /** The type of a piece of code. */
  async function typeOf(file: SourceFile, node: Node | null | undefined): Promise<Type | undefined> {
    return node ? guarded(`value ${file.path} ${node.id}`, () => typeOfNow(file, node)) : undefined;
  }

  /** Has a rule for each kind of code. Without a rule the type is unknown. */
  async function typeOfNow(file: SourceFile, node: Node): Promise<Type | undefined> {
    if (plainValues.has(node.type)) return plain;
    const field = (name: string) => node.childForFieldName(name);
    const first = childrenOf(node)[0];
    switch (node.type) {
      case "identifier":
        return selfType(file, node) ?? typeOfAll(await findName(file, node.text, node));
      case "attribute": {
        const object = await typeOf(file, field("object"));
        if (object?.is === "outside" && object.mayHoldOwn) return undefined;
        return typeOfAll(await membersOf(object, field("attribute")!.text));
      }
      case "call":
        return typeOfCall(file, node);
      case "await":
      case "parenthesized_expression":
        return typeOf(file, first);
      case "named_expression":
        return typeOf(file, field("value"));
      case "assignment":
        return typeOf(file, field("right"));
      case "conditional_expression":
        return anyOf([await typeOf(file, first), await typeOf(file, childrenOf(node)[2])]);
      case "boolean_operator":
        return anyOf([await typeOf(file, field("left")), await typeOf(file, field("right"))]);
      case "binary_operator": {
        const left = await typeOf(file, field("left"));
        return left?.is === "outside" && left.isPlain ? left : undefined;
      }
      case "subscript": {
        const value = await typeOf(file, field("value"));
        if (value?.is === "class") return value;
        return value?.is === "outside" ? (value.isPlain ? value : undefined) : elementOf(value, true);
      }
      case "list":
      case "tuple":
      case "set":
        return { is: "list", of: await typeOf(file, first) };
      case "dictionary":
        return { is: "map", of: await typeOf(file, first?.childForFieldName("value")) };
      case "list_comprehension":
      case "set_comprehension":
      case "generator_expression":
        return { is: "list", of: await typeOf(file, field("body")) };
      case "dictionary_comprehension":
        return { is: "map", of: await typeOf(file, field("body")?.childForFieldName("value")) };
    }
    return undefined;
  }

  /** The class of `self`, or of `cls` in a class method. */
  function selfType(file: SourceFile, node: Node): Type | undefined {
    let own = parentOfType(node, "function_definition");
    while (own && !isMethod(own)) own = parentOfType(own, "function_definition");
    if (!own || firstParameter(own)?.text !== node.text) return undefined;
    const decorators = decoratorsOf(own);
    if (decorators.includes("staticmethod")) return undefined;
    const name = own.childForFieldName("name")!.text;
    const isClass = decorators.includes("classmethod") || /^__(new|init_subclass|class_getitem)__$/.test(name);
    return { is: isClass ? "class" : "instance", file, node: parentOfType(own, "class_definition")! };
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
    if (!isDefinition(target)) return { is: "module", module: moduleOf(target.path) };
    const { file, node } = target;
    return guarded(`definition ${file.path} ${node.id}`, () => typeOfDefinition(file, node));
  }

  /** The type where a name is made: a class, a function, a parameter or a value. */
  async function typeOfDefinition(file: SourceFile, node: Node): Promise<Type | undefined> {
    const parent = node.parent!;
    if (parent.type === "class_definition") return { is: "class", file, node: parent };
    if (parent.type === "function_definition") {
      const type: Type = { is: "function", file, node: parent };
      const isValue = decoratorsOf(parent).some((name) => /(^|\.)(cached_)?property$/.test(name));
      return isValue ? resultOf(type) : type;
    }
    const isSplat = parent.type.endsWith("_splat_pattern");
    const holder = isSplat ? parent.parent! : parent;
    if (/^typed_(default_)?parameter$/.test(holder.type)) {
      const type = await interpret(file, holder.childForFieldName("type"));
      return isSplat ? { is: parent.type.startsWith("list") ? "list" : "map", of: type } : type;
    }
    if (holder.type === "default_parameter") {
      const type = await typeOf(file, holder.childForFieldName("value"));
      return type?.is === "outside" && type.isPlain ? type : undefined;
    }
    return typeOfAssigned(file, parent.type === "attribute" ? parent : node);
  }

  /** The type of the value that a name got. */
  async function typeOfAssigned(file: SourceFile, target: Node): Promise<Type | undefined> {
    if (target.parent!.type === "named_expression") return typeOf(file, target.parent!.childForFieldName("value"));
    const holder = targetOf(target);
    if (!holder) return undefined;
    const isWhole = isSameNode(holder.childForFieldName("left"), target);
    if (holder.type === "assignment") {
      const written = holder.childForFieldName("type");
      if (written) return interpret(file, written);
      const value = holder.childForFieldName("right");
      if (isWhole) return typeOf(file, value);
      const isPair = target.parent!.type === "pattern_list" && value?.type === "expression_list";
      const index = childrenOf(target.parent).findIndex((one) => isSameNode(one, target));
      return isPair ? typeOf(file, childrenOf(value)[index]) : undefined;
    }
    if (/^for_/.test(holder.type)) return isWhole ? elementOf(await typeOf(file, holder.childForFieldName("right"))) : undefined;
    if (holder.parent?.type === "with_item" && target.parent!.type === "as_pattern_target") {
      const context = await typeOf(file, childrenOf(holder)[0]);
      if (context?.is === "context") return context.of;
      if (context?.is === "outside") return context;
      return resultOf(await typeOfAll(await membersOf(context, "__enter__")), context);
    }
    if (holder.parent?.type === "except_clause") return instanceOf(await typeOf(file, childrenOf(holder)[0]));
    return undefined;
  }

  /** The type that is written in the code, like `list[Order]`. */
  async function interpret(file: SourceFile, node: Node | null | undefined): Promise<Type | undefined> {
    return node ? guarded(`type ${file.path} ${node.id}`, () => interpretNow(file, node)) : undefined;
  }

  /** Reads each way to write a type, also one in quotes. */
  async function interpretNow(file: SourceFile, node: Node): Promise<Type | undefined> {
    const first = childrenOf(node)[0];
    switch (node.type) {
      case "type":
        return interpret(file, first);
      case "identifier":
        return interpretName(file, node.text, node);
      case "attribute":
        return instanceOf(await typeOf(file, node));
      case "string": {
        const written = childOfType(node, "string_content")?.text ?? "";
        const inside = /^(?:Optional\[)?["']?([\w.]+)["']?\]?$/.exec(written)?.[1];
        return inside && !inside.includes(".") ? interpretName(file, inside, node) : undefined;
      }
      case "binary_operator":
        return anyOf([
          await interpret(file, node.childForFieldName("left")),
          await interpret(file, node.childForFieldName("right")),
        ]);
      case "union_type":
        return anyOf(await Promise.all(childrenOf(node).map((child) => interpret(file, child))));
      case "generic_type":
      case "subscript": {
        const name = (node.type === "subscript" ? node.childForFieldName("value")! : first).text.split(".").at(-1)!;
        const values = node.type === "subscript" ? childrenOf(node).slice(1) : childrenOf(childrenOf(node)[1]);
        return interpretGeneric(file, node, name, values);
      }
    }
    return undefined;
  }

  /** Reads a type with others inside it, like `dict[str, Order]`. */
  async function interpretGeneric(file: SourceFile, node: Node, name: string, values: Node[]) {
    if (name === "Union") return anyOf(await Promise.all(values.map((value) => interpret(file, value))));
    if (listTypes.test(name)) return { is: "list", of: await interpret(file, values[0]) } as Type;
    if (mapTypes.test(name)) return { is: "map", of: await interpret(file, values[1]) } as Type;
    if (/^(AbstractAsync|Abstract|Async)?ContextManager$/.test(name)) return { is: "context", of: await interpret(file, values[0]) } as Type;
    if (sameAsArgument.test(name)) return interpret(file, name === "Coroutine" ? values[2] : values[0]);
    if (name === "Type" || name === "type") {
      const type = await interpret(file, values[0]);
      return type?.is === "instance" ? ({ ...type, is: "class" } as Type) : undefined;
    }
    const type = await interpret(file, childrenOf(node)[0]);
    if (type?.is !== "outside") return type;
    const given = await Promise.all(values.map((value) => interpret(file, value)));
    return { ...type, mayHoldOwn: given.some((one) => one?.is !== "outside") } as Type;
  }

  /** Reads the name of a type. It can be another name for a longer type. */
  async function interpretName(file: SourceFile, name: string, from: Node): Promise<Type | undefined> {
    if (/^(Any|object|None|TypeVar)$/.test(name)) return undefined;
    if (/^(str|bytes|int|float|bool)$/.test(name)) return plain;
    if (name === "Self") {
      const own = parentOfType(from, "class_definition");
      return own && { is: "instance", file, node: own };
    }
    const targets = await findName(file, name, from);
    const [target] = targets;
    if (targets.length === 1 && isDefinition(target) && target.kind === "variable") {
      const value = targetOf(target.node)?.childForFieldName("right");
      return value && !/^(call|string)$/.test(value.type) ? interpret(target.file, value) : undefined;
    }
    return instanceOf(await typeOfAll(targets));
  }

  /** What a call gives back. */
  async function typeOfCall(file: SourceFile, call: Node): Promise<Type | undefined> {
    const callee = call.childForFieldName("function")!;
    if (callee.text === "super") {
      const own = parentOfType(call, "class_definition");
      return own && anyOf((await parentsOf(file, own)).map(instanceOf));
    }
    if (callee.type === "attribute") {
      const object = await typeOf(file, callee.childForFieldName("object"));
      const name = callee.childForFieldName("attribute")!.text;
      if (object?.is === "outside" && object.isPlain) return object;
      if (object?.is === "map" && /^(get|pop|setdefault)$/.test(name)) return object.of;
      if (object?.is === "map" && name === "values") return { is: "list", of: object.of };
      if (object?.is === "list" && name === "pop") return object.of;
      if (object?.is === "list" || object?.is === "map") return /^copy$/.test(name) ? object : undefined;
    }
    const type = await typeOf(file, callee);
    if (type?.is !== "outside") return resultOf(type);
    if (plainCalls.test(callee.text)) return plain;
    if (callee.type === "identifier" && type.from === pythonItself) {
      const values = childrenOf(call.childForFieldName("arguments"));
      const isSameList = /^(list|sorted|set|tuple|reversed|iter|frozenset)$/.test(callee.text);
      if (isSameList) return { is: "list", of: elementOf(await typeOf(file, values[0])) };
      return callee.text === "next" ? elementOf(await typeOf(file, values[0])) : undefined;
    }
    const isKnown = await hasOnlyOutsideValues(file, call);
    return isKnown ? { is: "outside", from: type.from === pythonItself ? pythonItself : "" } : undefined;
  }

  /**
   * A function from outside can give back what we put in.
   * So its result is only from outside when everything we gave it is too.
   */
  async function hasOnlyOutsideValues(file: SourceFile, call: Node): Promise<boolean> {
    for (const value of childrenOf(call.childForFieldName("arguments"))) {
      const own = value.type === "keyword_argument" ? value.childForFieldName("value")! : value;
      if (own.type !== "none" && (await typeOf(file, own))?.is !== "outside") return false;
    }
    return true;
  }

  /** What a function gives back: the written type, or else what its `return`s say. */
  async function resultOf(type: Type | undefined, self?: Type): Promise<Type | undefined> {
    if (type?.is === "class") return { ...type, is: "instance" };
    if (type?.is === "outside") return type;
    if (type?.is !== "function") return undefined;
    const { file, node } = type;
    const written = node.childForFieldName("return_type");
    const isContext = decoratorsOf(node).some((name) => /(^|\.)(async)?contextmanager$/.test(name));
    if (written) {
      const result = await interpret(file, written);
      return isContext ? { is: "context", of: elementOf(result) } : result;
    }
    if (isContext || node.descendantsOfType("yield").length > 0) return undefined;
    return guarded(`result ${file.path} ${node.id}`, async () => {
      const values = node.descendantsOfType("return_statement").flatMap((statement) => {
        const isOwn = isSameNode(parentOfType(statement, "function_definition", "lambda"), node);
        return isOwn && statement ? (childrenOf(statement)[0] ?? []) : [];
      });
      const types: (Type | undefined)[] = [];
      for (const value of values) {
        if (value.type === "none") continue;
        types.push(self && value.text === firstParameter(node)?.text ? self : await typeOf(file, value));
      }
      return types.includes(undefined) ? undefined : anyOf(types);
    });
  }

  /** Where the name in `call(name=1)` is made. */
  async function findKeyword(file: SourceFile, node: Node): Promise<Target[]> {
    const call = node.parent!.parent!.parent!;
    if (call.type !== "call") return [];
    return keywordOf(await typeOf(file, call.childForFieldName("function")), node.text);
  }

  /** The parameter with this name, or the field of a dataclass. */
  async function keywordOf(type: Type | undefined, name: string): Promise<Target[]> {
    if (type?.is === "outside") return [{ outside: type.from }];
    if (type?.is === "function") return parameterNamed(type.file, type.node, name);
    if (type?.is !== "class") return [];
    const [maker] = await membersOf({ ...type, is: "instance" }, "__init__");
    if (maker && isDefinition(maker)) return keywordOf({ is: "function", file: maker.file, node: maker.node.parent! }, name);
    return decoratorsOf(type.node).some((text) => /dataclass/.test(text)) || !maker || type.node.childForFieldName("superclasses")
      ? membersOf(type, name)
      : [];
  }

  return { typeOf, membersOf, findName, findKeyword };
}

/** Names in the class itself, or on `self` in its methods. `__init__` goes first. */
function ownMembers(file: SourceFile, own: Node, name: string): Definition[] {
  const inBody = bindingsIn(file, name, own).filter(({ node }) => {
    const method = node.parent!;
    if (method.type !== "function_definition") return true;
    return !decoratorsOf(method).some((text) => new RegExp(`^${name}\\.(setter|deleter|getter)$`).test(text));
  });
  if (inBody.length > 0) return lastValue(inBody, own);
  const onSelf = findNames(file, name).filter((node) => {
    const attribute = node.parent!;
    if (attribute.type !== "attribute" || !isSameNode(attribute.childForFieldName("attribute"), node)) return false;
    return isOnSelf(attribute) && targetOf(attribute) && isSameNode(parentOfType(attribute, "class_definition"), own);
  });
  const inMaker = onSelf.filter((node) => {
    return parentOfType(node, "function_definition")!.childForFieldName("name")!.text === "__init__";
  });
  const chosen = inMaker.length > 0 ? inMaker.slice(0, 1) : onSelf;
  return chosen.map((node) => ({ file, node, kind: "property" }));
}

/** The parameter of a function with this name. */
function parameterNamed(file: SourceFile, own: Node, name: string): Definition[] {
  for (const parameter of childrenOf(own.childForFieldName("parameters"))) {
    const node = parameter.type === "identifier" ? parameter : childrenOf(parameter)[0];
    if (node?.type === "identifier" && node.text === name) return [{ file, node, kind: "parameter" }];
  }
  return [];
}

/** From a class to a value of that class. */
function instanceOf(type: Type | undefined): Type | undefined {
  if (type?.is === "class") return { ...type, is: "instance" };
  if (type?.is === "any of") return anyOf(type.types.map(instanceOf));
  return type?.is === "outside" ? type : undefined;
}

/** What you get out of a list or a dict. */
function elementOf(type: Type | undefined, byKey = false): Type | undefined {
  if (type?.is === "list") return type.of;
  if (type?.is === "map") return byKey ? type.of : undefined;
  return type?.is === "outside" && type.isPlain ? type : undefined;
}

