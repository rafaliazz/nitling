/** Finds the pictures in a piece of HTML. Nothing else of HTML is used. */

import type { Theme } from "../app/theme.ts";

export type HtmlPicture = { address: string; alt: string; width?: string; height?: string };

const value = /"[^"]*"|'[^']*'|[^\s"'=<>`]+/.source;
const wrapper = String.raw`<(?:p|div|center|picture)(?:\s+align=(?:${value}))?\s*>|</(?:p|div|center|picture)\s*>|<br\s*/?>`;
const picture = String.raw`<(?:img|source)(?:\s+(?:src|srcset|media|alt|width|height|align)\s*=\s*(?:${value}))*\s*/?>`;
const onlyPictures = new RegExp(String.raw`^(?:\s|${wrapper}|${picture})*$`, "i");
const size = /^\d{1,4}(px|%)?$/;

/** Says if there is nothing in it that the pictures don't show. */
export function isOnlyPictures(html: string): boolean {
  return onlyPictures.test(html);
}

/**
 * Reads the few attributes that are needed. The parser runs nothing and loads nothing.
 * `<picture>` can have another picture for dark and for light.
 */
export function picturesIn(html: string, theme: Theme): HtmlPicture[] {
  if (!/<img\b/i.test(html)) return [];
  const { body } = new DOMParser().parseFromString(html, "text/html");
  return [...body.querySelectorAll("img")].map((image) => {
    const sources = [...(image.closest("picture")?.querySelectorAll("source") ?? [])];
    const source = sources.find(({ media }) => media.replace(/\s/g, "") === `(prefers-color-scheme:${theme})`);
    const [forTheme] = source?.srcset.trim().split(/[\s,]+/) ?? [];
    /** A size, or nothing when it is something else. */
    const sizeOf = (name: string) => size.exec(image.getAttribute(name)?.trim() ?? "")?.[0];
    const address = forTheme || (image.getAttribute("src") ?? "");
    return { address, alt: image.alt, width: sizeOf("width"), height: sizeOf("height") };
  });
}
