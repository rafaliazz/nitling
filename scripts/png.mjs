/** Makes PNG files of the page small, and joins them into one that moves. */

import { crc32, deflateSync, inflateSync } from "node:zlib";

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const mostColors = 256;
const exactColors = 48;

/** Reads the size and the pixels of a screenshot. Each pixel is one number with its red, green and blue. */
function readPixels(file) {
  const parts = [];
  for (let at = 8; at < file.length; at += 12 + file.readUInt32BE(at)) {
    if (file.toString("latin1", at + 4, at + 8) === "IDAT") parts.push(file.subarray(at + 8, at + 8 + file.readUInt32BE(at)));
  }
  const [width, height, samples] = [file.readUInt32BE(16), file.readUInt32BE(20), file[25] === 6 ? 4 : 3];
  const packed = inflateSync(Buffer.concat(parts));
  const pixels = new Uint32Array(width * height);
  const length = width * samples;
  let above = new Uint8Array(length);
  for (let y = 0; y < height; y++) {
    const start = y * (length + 1);
    const row = new Uint8Array(length);
    for (let x = 0; x < length; x++) {
      const left = x < samples ? 0 : row[x - samples];
      const corner = x < samples ? 0 : above[x - samples];
      const guess = [0, left, above[x], (left + above[x]) >> 1, closest(left, above[x], corner)][packed[start]];
      row[x] = packed[start + 1 + x] + guess;
    }
    for (let x = 0; x < width; x++) {
      pixels[y * width + x] = (row[x * samples] << 16) | (row[x * samples + 1] << 8) | row[x * samples + 2];
    }
    above = row;
  }
  return { width, height, pixels };
}

/** The guess of PNG that is called Paeth: which neighbour is most like left + above - corner. */
function closest(left, above, corner) {
  const [toLeft, toAbove, toCorner] = [Math.abs(above - corner), Math.abs(left - corner), Math.abs(left + above - 2 * corner)];
  if (toLeft <= toAbove && toLeft <= toCorner) return left;
  return toAbove <= toCorner ? above : corner;
}

const channels = (color) => [(color >> 16) & 255, (color >> 8) & 255, color & 255];

/** Chooses 256 colours. The most used ones stay exact, and the rest are split into groups that look alike. */
function chooseColors(counts) {
  const byUse = [...counts].sort((a, b) => b[1] - a[1]);
  const exact = byUse.slice(0, exactColors).map(([color]) => color);
  const describe = (colors) => {
    const spread = [0, 1, 2].map((channel) => {
      const values = colors.map(({ parts }) => parts[channel]);
      return values.reduce((most, value) => Math.max(most, value), 0) - values.reduce((least, value) => Math.min(least, value), 255);
    });
    const widest = Math.max(...spread);
    return { colors, channel: spread.indexOf(widest), size: widest * Math.sqrt(colors.length) };
  };
  const rest = byUse.slice(exactColors).map(([color, count]) => ({ parts: channels(color), weight: Math.sqrt(count) }));
  const groups = rest.length > 0 ? [describe(rest)] : [];
  while (groups.length > 0 && groups.length < mostColors - exact.length) {
    const largest = groups.reduce((best, group) => (group.size > best.size ? group : best));
    if (largest.size === 0) break;
    const sorted = largest.colors.toSorted((a, b) => a.parts[largest.channel] - b.parts[largest.channel]);
    const middle = sorted.length >> 1;
    groups.splice(groups.indexOf(largest), 1, describe(sorted.slice(0, middle)), describe(sorted.slice(middle)));
  }
  const averages = groups.map(({ colors }) => {
    const weight = colors.reduce((sum, color) => sum + color.weight, 0);
    const [red, green, blue] = [0, 1, 2].map((channel) =>
      Math.round(colors.reduce((sum, color) => sum + color.parts[channel] * color.weight, 0) / weight),
    );
    return (red << 16) | (green << 8) | blue;
  });
  return [...exact, ...averages];
}

/** Gives every colour its nearest one in the list. */
function nearestIn(palette) {
  const parts = palette.map(channels);
  const known = new Map(palette.map((color, index) => [color, index]));
  return (color) => {
    if (known.has(color)) return known.get(color);
    const [red, green, blue] = channels(color);
    let best = 0;
    let least = Infinity;
    parts.forEach(([r, g, b], index) => {
      const distance = 2 * (r - red) ** 2 + 4 * (g - green) ** 2 + 3 * (b - blue) ** 2;
      if (distance < least) [best, least] = [index, distance];
    });
    known.set(color, best);
    return best;
  };
}

/** Writes one part of a PNG file, with its length and its checksum. */
function writePart(name, data) {
  const named = Buffer.concat([Buffer.from(name, "latin1"), data]);
  const [length, checksum] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  checksum.writeUInt32BE(crc32(named));
  return Buffer.concat([length, named, checksum]);
}

/** The part of a frame that is different from the one before it. */
function findChanged({ width, height, pixels }, before) {
  let [left, top, right, bottom] = before ? [width, height, 1, 1] : [0, 0, width, height];
  before?.pixels.forEach((color, at) => {
    if (color === pixels[at]) return;
    const [x, y] = [at % width, Math.floor(at / width)];
    [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x + 1), Math.max(bottom, y + 1)];
  });
  return { left: Math.min(left, right - 1), top: Math.min(top, bottom - 1), right, bottom };
}

/** Makes one small PNG. With more than one frame it moves, and each frame has its own time in milliseconds. */
export function makePng(frames) {
  const pictures = frames.map(({ file }) => readPixels(file));
  const { width, height } = pictures[0];
  const counts = new Map();
  for (const { pixels } of pictures) for (const color of pixels) counts.set(color, (counts.get(color) ?? 0) + 1);
  const palette = chooseColors(counts);
  const nearest = nearestIn(palette);

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 3], 8);
  const parts = [writePart("IHDR", header)];
  if (frames.length > 1) {
    const about = Buffer.alloc(8);
    about.writeUInt32BE(frames.length);
    parts.push(writePart("acTL", about));
  }
  parts.push(writePart("PLTE", Buffer.from(palette.flatMap(channels))));

  let number = 0;
  const numbered = () => {
    const place = Buffer.alloc(4);
    place.writeUInt32BE(number++);
    return place;
  };
  pictures.forEach((picture, index) => {
    const { left, top, right, bottom } = findChanged(picture, pictures[index - 1]);
    const rows = Array.from({ length: bottom - top }, (_, y) => {
      const start = (top + y) * width;
      return [0, ...Array.from(picture.pixels.subarray(start + left, start + right), nearest)];
    });
    const packed = deflateSync(Buffer.from(rows.flat()), { level: 9, memLevel: 9 });
    if (frames.length > 1) {
      const control = Buffer.alloc(22);
      [right - left, bottom - top, left, top].forEach((value, place) => control.writeUInt32BE(value, place * 4));
      control.writeUInt16BE(frames[index].time, 16);
      control.writeUInt16BE(1000, 18);
      parts.push(writePart("fcTL", Buffer.concat([numbered(), control])));
    }
    parts.push(index === 0 ? writePart("IDAT", packed) : writePart("fdAT", Buffer.concat([numbered(), packed])));
  });
  return Buffer.concat([signature, ...parts, writePart("IEND", Buffer.alloc(0))]);
}
