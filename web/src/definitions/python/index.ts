/** The rules for Python: from a name to where it is made. */

import type { Node } from "web-tree-sitter";
import type { Language } from "../language.ts";
import type { Project, SourceFile } from "../project.ts";
import { isSameNode } from "../syntax.ts";
import type { Kind, Target } from "../syntax.ts";
import { bindingOf } from "./bindings.ts";
import { findInModule, findModule, readImport, wholeModule } from "./modules.ts";
import { readTypes } from "./types.ts";

export const python: Language = {
  isName: ({ type }) => type === "identifier",
  bindingOf,
  resolve,
  wantedKinds,
};

/** Looks at where the name is used, and follows it: an import, something after a dot, or a plain name. */
async function resolve(project: Project, file: SourceFile, node: Node): Promise<Target[]> {
  const imported = readImport(node);
  if (imported) {
    const module = await findModule(project, file.path, imported.module);
    return imported.name === undefined ? wholeModule(module) : findInModule(project, module, imported.name);
  }
  const types = readTypes(project);
  const parent = node.parent!;
  const isField = (name: string) => isSameNode(parent.childForFieldName(name), node);
  if (parent.type === "attribute" && isField("attribute")) {
    return types.membersOf(await types.typeOf(file, parent.childForFieldName("object")), node.text);
  }
  if (parent.type === "keyword_argument" && isField("name")) return types.findKeyword(file, node);
  if (parent.type === "keyword_pattern" || bindingOf(node)) return [];
  return types.findName(file, node.text, node);
}

/** What the name most likely is, to put the best guess first. */
function wantedKinds(node: Node): Kind[] {
  const parent = node.parent!;
  if (parent.type === "keyword_argument") return ["parameter", "property", "variable"];
  if (parent.type === "attribute") {
    const isCalled = isSameNode(parent.parent?.childForFieldName("function"), parent);
    return isCalled ? ["method", "function", "class"] : ["property", "method", "variable", "function", "class"];
  }
  if (parent.type === "type") return ["class", "type"];
  return isSameNode(parent.childForFieldName("function"), node) ? ["function", "class"] : ["variable", "class", "function"];
}
