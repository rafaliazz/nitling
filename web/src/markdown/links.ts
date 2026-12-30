/** Where a link in a Markdown file goes. */

export type Link =
  | { to: "web"; address: string }
  | { to: "file"; path: string; line: number }
  | { to: "heading"; name: string };

const repo = "https://repo.invalid";
const allowed = ["http:", "https:", "mailto:"];

/**
 * A website, a file in the repo or a heading.
 * Anything else, like `javascript:`, gives nothing and doesn't become a link.
 */
export function readLink(address: string, from = ""): Link | undefined {
  try {
    const url = new URL(address, `${repo}/${from.split("/").map(encodeURIComponent).join("/")}`);
    if (url.origin !== repo) return allowed.includes(url.protocol) ? { to: "web", address: url.href } : undefined;
    const name = decodeURIComponent(address.slice(1)).toLowerCase();
    if (address.startsWith("#")) return name ? { to: "heading", name } : undefined;
    const path = decodeURIComponent(url.pathname.slice(1));
    return path ? { to: "file", path, line: Number(/^#L(\d+)/.exec(url.hash)?.[1] ?? 0) } : undefined;
  } catch {
    return undefined;
  }
}
