/** What JavaScript, the browser and React have, and what they give back. */

export const listTypes = new Set(["Array", "ReadonlyArray", "Set", "ReadonlySet", "Iterable", "IterableIterator"]);

export const sameAsArgument = new Set([
  "Partial",
  "Required",
  "Readonly",
  "NonNullable",
  "Pick",
  "Omit",
  "Extract",
  "Exclude",
  "PropsWithChildren",
]);

export const elementCallbacks = new Set([
  "map",
  "flatMap",
  "filter",
  "forEach",
  "find",
  "findLast",
  "findIndex",
  "findLastIndex",
  "some",
  "every",
  "sort",
  "toSorted",
  "reduce",
  "reduceRight",
]);

export const givesSameList = new Set([
  "filter",
  "slice",
  "concat",
  "reverse",
  "toReversed",
  "sort",
  "toSorted",
  "splice",
  "toSpliced",
  "with",
  "values",
]);

export const givesElement = new Set(["find", "findLast", "at", "pop", "shift"]);

const hooks: Record<string, "result" | "callback" | "box" | "state"> = {
  useMemo: "result",
  useCallback: "callback",
  useEffectEvent: "callback",
  useRef: "box",
  useState: "state",
};

/** What a React hook does with the value or function you give it. */
export function hookResult(name: string) {
  return Object.hasOwn(hooks, name) ? hooks[name] : undefined;
}

/** Says if a name that nobody made is surely from outside. Those with a capital count too. */
export function isLibraryValue(name: string): boolean {
  return isBrowser(name) || /^([A-Z]\w*|process|globalThis|module|require|fetch)$/.test(name);
}

/** Says if this comes from the browser. */
export function isBrowser(text: string): boolean {
  return /^(document|window|location|history|navigator|localStorage|sessionStorage|console|performance|HTML\w*|\w*Element|\w*Event|Node|Document|ShadowRoot|Response|Request|Headers|URL)\b/.test(text);
}
