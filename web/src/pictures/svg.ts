/** Checks an SVG before the browser draws it. A few lines of it can keep the browser busy for hours. */

const mostRepeated = 20_000;
const mostSearches = 10_000_000;
const tooMuch = "Nitling can't draw this picture safely.";
const noPicture = /(^|[\s("',])data:(?!image\/(?!svg))/i;
const isColour = /^[\s;]*(#[\da-f]{3,8}[\s;]*)+$/i;

/** One element that uses another, and how often that one is drawn for it. */
type Use = { target: Element; times: "once" | "for each child" | "for each corner" };
type Count = { own: number; corners: number; drawn: number };

/**
 * Gives the pictures inside the SVG, so that their size can be checked too.
 * It only reads: the parser runs nothing and loads nothing.
 */
export function checkSvg(text: string): string[] {
  const svg = new DOMParser().parseFromString(text, "image/svg+xml");
  const all = [...svg.querySelectorAll("*")];
  const styles = [...svg.querySelectorAll("style")].map(({ textContent }) => textContent);
  const inside = styles.flatMap(picturesIn);
  for (const { localName, attributes } of all) {
    const isAnimation = /^(set|animate)/i.test(localName);
    for (const { name, value } of attributes) {
      const address = withoutBreaks(value);
      const hidesName = value.includes("\\") && !name.includes(":");
      const changesUse = isAnimation && value.includes("#") && !/href$/i.test(name) && !isColour.test(value);
      if (hidesName || changesUse || noPicture.test(address)) throw new Error(tooMuch);
      inside.push(...picturesIn(address));
    }
  }
  const hasOtherStyles = [...svg.childNodes].some(({ nodeName }) => nodeName === "xml-stylesheet");
  if (hasOtherStyles || countRepeated(svg, all, styles) > mostRepeated) throw new Error(tooMuch);
  return inside;
}

/**
 * Counts how many elements are drawn more than once.
 * One element can use another, and that one a third, so ten short lines can become a billion elements.
 */
function countRepeated(svg: Document, all: Element[], styles: string[]): number {
  const byId = new Map(all.toReversed().map((element) => [element.id, element]));
  byId.delete("");
  const styled = readStyles(svg, all, styles, byId);
  const counts = new Map<Element, Count>();

  /** An element that uses itself counts as endless. */
  const count = (element: Element): Count => {
    const known = counts.get(element);
    if (known) return known;
    counts.set(element, { own: 1, corners: 1, drawn: Infinity });
    const children = [...element.children].map(count);
    const line = (element.getAttribute("d") ?? "") + (element.getAttribute("points") ?? "");
    const own = children.reduce((total, child) => total + child.own, 1);
    const corners = children.reduce((total, child) => total + child.corners, 1 + line.length / 2);
    const times = { once: 1, "for each child": own, "for each corner": corners };
    let drawn = children.reduce((total, child) => total + child.drawn, 1);
    const attributes = [...element.attributes].flatMap(({ name, value }) => usesIn(name, value, byId));
    for (const use of [attributes, styled.get(element) ?? []].flat()) drawn += count(use.target).drawn * times[use.times];
    counts.set(element, { own, corners, drawn });
    return { own, corners, drawn };
  };

  try {
    return count(svg.documentElement).drawn - all.length;
  } catch {
    return Infinity;
  }
}

/** What each element uses because of a style. Looking up very many styles is too much work by itself. */
function readStyles(svg: Document, all: Element[], styles: string[], byId: Map<string, Element>): Map<Element, Use[]> {
  const found = new Map<Element, Use[]>();
  const selectors = styles.reduce((total, text) => total + text.split(/[{,]/).length, 0);
  let searches = selectors * all.length;
  for (const text of styles) {
    const loadsMore = /@import/i.test(text) && /data:(?!image|font)/i.test(text);
    if (searches > mostSearches || loadsMore || /\\|data:image\/svg/i.test(text)) throw new Error(tooMuch);
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(text);
    for (const rule of sheet.cssRules) {
      const uses = usesIn("style", rule.cssText, byId);
      if (uses.length === 0) continue;
      const isPlain = rule instanceof CSSStyleRule && rule.cssRules.length === 0 && !rule.cssText.includes("\\");
      if (!isPlain) throw new Error(tooMuch);
      for (const element of svg.querySelectorAll(rule.selectorText)) {
        searches += uses.length;
        if (searches > mostSearches) throw new Error(tooMuch);
        if (!found.has(element)) found.set(element, []);
        found.get(element)!.push(...uses);
      }
    }
  }
  return found;
}

/**
 * The elements that an attribute or a style uses, like `#a` in a link and `url(#a)` everywhere else.
 * A colour or a line is also for the children, and a marker is drawn on every corner of a line.
 */
function usesIn(name: string, value: string, byId: Map<string, Element>): Use[] {
  const addresses = /href$/i.test(name)
    ? [value]
    : [...value.matchAll(/url\(\s*(?:"([^"]*)|'([^']*)|([^)]*))/gi)].map(([, ...texts]) => texts.find(Boolean) ?? "");
  const about = name + value;
  const times = /marker|--/.test(about) ? "for each corner" : /fill|stroke|style/.test(about) ? "for each child" : "once";
  return addresses.flatMap((address) => {
    const id = withoutBreaks(address).split("#").slice(1).join("#");
    const target = byId.get(id) ?? (id.includes("%") ? byId.get(decodeURIComponent(id)) : undefined);
    return target ? [{ target, times }] : [];
  });
}

/** The pictures that are written out in this text. */
function picturesIn(text: string): string[] {
  return text.match(/data:image\/[^\s"')]+/gi) ?? [];
}

/** An address as the browser reads it. It skips line breaks. */
function withoutBreaks(address: string): string {
  return address.replace(/[\t\n\r]/g, "").trim();
}
