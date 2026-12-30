/**
 * Gets pictures of the repo and checks them before they are on the page.
 * They become `data:` addresses. An address on the server would have to work without the secret.
 */

import { readPicture } from "../shared/api.ts";
import { checkSvg } from "./svg.ts";

export type Place = { branch: string; commit: string; path: string };
export type Loaded = { src: string; width: number; height: number; bytes: number };

const mostPixels = 50_000_000;
const mostKept = 64 * 1024 * 1024;
const mostAtOnce = 4;
/** With the encoding, because the file could name another one than we read it with. */
const svgType = "image/svg+xml;charset=utf-8";
const kept = new Map<string, Loaded>();
const asked = new Map<string, Promise<Loaded>>();
const sizes = new Map<string, { width: number; height: number }>();
const row: (() => void)[] = [];
let busy = 0;

/** A name for this picture at this commit. */
export function keyOf({ branch, commit, path }: Place): string {
  return `${branch} ${commit} ${path}`;
}

/** The picture, if we still have it. */
export function keptPicture(key: string): Loaded | undefined {
  const picture = kept.get(key);
  if (picture) {
    kept.delete(key);
    kept.set(key, picture);
  }
  return picture;
}

/** The size it had, also when the picture itself was forgotten. */
export function knownSize(key: string) {
  return sizes.get(key);
}

/**
 * Loads a few at a time. The first ones push the others away from the screen,
 * so a picture is asked for only if it is still wanted when it is its turn.
 */
export async function loadPicture(place: Place, isWanted: () => boolean): Promise<Loaded | undefined> {
  if (busy < mostAtOnce) busy += 1;
  else await new Promise<void>((start) => row.push(start));
  try {
    if (!isWanted()) return undefined;
    const key = keyOf(place);
    const known = keptPicture(key);
    if (known) return known;
    const loading = asked.get(key) ?? read(place).finally(() => asked.delete(key));
    asked.set(key, loading);
    return await loading;
  } finally {
    const next = row.shift();
    if (next) next();
    else busy -= 1;
  }
}

/** Reads one picture, and keeps it as long as there is room. */
async function read(place: Place): Promise<Loaded> {
  const blob = await readPicture(place.branch, place.commit, place.path);
  const isSvg = blob.type.startsWith("text/");
  if (isSvg) await checkInside(await blob.text());
  const src = await toAddress(isSvg ? blob.slice(0, blob.size, svgType) : blob);
  const { width, height } = await measure(src);
  if (!isSvg && width * height > mostPixels) {
    throw new Error(`This picture is too large to show (${width} × ${height} pixels).`);
  }
  const picture = { src, width, height, bytes: blob.size };
  sizes.set(keyOf(place), { width, height });
  keep(keyOf(place), picture);
  return picture;
}

/** An SVG can have other pictures in it. Together they have the same limit. */
async function checkInside(text: string) {
  let pixels = 0;
  for (const address of checkSvg(text)) {
    const { width, height } = await measure(address).catch(() => ({ width: 0, height: 0 }));
    pixels += width * height;
    if (pixels > mostPixels) throw new Error("The pictures inside this picture are too large to show.");
  }
}

/** Asks the browser how large a picture is. It reads only the start for that, and draws nothing. */
function measure(src: string): Promise<{ width: number; height: number }> {
  const image = new Image();
  return new Promise((done, fail) => {
    image.onload = () => done({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => fail(new Error("The browser can't show this picture. It may be damaged."));
    image.src = src;
  });
}

/** Writes the bytes as an address. */
function toAddress(blob: Blob): Promise<string> {
  const reader = new FileReader();
  return new Promise((done, fail) => {
    reader.onload = () => done(reader.result as string);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Forgets the picture that was used longest ago when there is no room. */
function keep(key: string, picture: Loaded) {
  kept.set(key, picture);
  let total = [...kept.values()].reduce((total, { src }) => total + src.length, 0);
  for (const [oldest, { src }] of kept) {
    if (total <= mostKept) return;
    kept.delete(oldest);
    total -= src.length;
  }
}
