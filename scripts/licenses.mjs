/**
 * Prints the licenses of everything that Nitling contains, for the release.
 * It stops when a license is missing or doesn't fit.
 */

import { execFileSync } from "node:child_process";
import { existsSync, globSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { leftOut } from "../web/leftOut.js";

const fitting = ["MIT", "Apache-2.0", "ISC", "BSD-2-Clause", "BSD-3-Clause"];
const checkedByHand = {
  langs: [
    ...["apache", "apex", "asciidoc", "cue", "llvm", "luau", "nim", "purescript", "sass", "wolfram"],
    ...["bird2", "hcl", "rhai", "terraform"],
    ...["abap", "applescript", "erb", "logo", "mipsasm", "po", "toml", "yaml"],
    ...["hurl", "kusto", "matlab", "rel", "sparql", "ts-tags", "tsx-tags", "turtle"],
  ],
  themes: [],
};

const project = dirname(import.meta.dirname);
const web = join(project, "web");
const packages = [...crates(), ...pagePackages()];
const withoutText = packages.filter(({ texts }) => texts.length === 0);
const notFitting = [...findNotFitting("langs", "tm-grammars"), ...findNotFitting("themes", "tm-themes")];
const otherVersions = packedByShiki().filter(({ version, installed }) => version !== installed);

if (otherVersions.length > 0) {
  console.error("Shiki contains other versions than web/package.json has. Change these to the same version:");
  for (const { name, version } of otherVersions) console.error(`  ${name} ${version}`);
  process.exitCode = 1;
} else if (withoutText.length > 0) {
  console.error("No license text found for:");
  for (const { name, folder } of withoutText) console.error(`  ${name} in ${folder}`);
  console.error("Run `npm --prefix web ci` first if a folder is missing.");
  process.exitCode = 1;
} else if (notFitting.length > 0) {
  console.error(`The page contains these, but their license isn't one of ${fitting.join(", ")}:`);
  for (const { name, license } of notFitting) console.error(`  ${name}: ${license}`);
  console.error("Read the license. Then add the name to checkedByHand here, or to web/leftOut.js.");
  process.exitCode = 1;
} else {
  const more = read(join(import.meta.dirname, "more-licenses.txt"));
  process.stdout.write(`Nitling contains these packages.\n\n${packages.map(describe).join("\n")}\n${more}\n`);
}

/** The Rust packages. */
function crates() {
  const options = ["metadata", "--locked", "--format-version", "1"];
  const output = execFileSync("cargo", options, { cwd: project, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return JSON.parse(output)
    .packages.filter(({ source }) => source !== null)
    .map(({ name, version, license, manifest_path }) => {
      const folder = dirname(manifest_path);
      return { name: `${name} ${version} (Rust)`, license, folder, texts: findTexts(folder) };
    });
}

/** The npm packages that end up in the page, and not the ones that only build it. */
function pagePackages() {
  const locked = JSON.parse(readFileSync(join(web, "package-lock.json"), "utf8")).packages;
  const imported = importedPackages();
  for (const { name } of packedByShiki()) imported.add(name);
  return Object.entries(locked)
    .filter(([path, { dev }]) => path !== "" && (!dev || imported.has(path.replace("node_modules/", ""))))
    .map(([path, { version, license }]) => {
      const folder = join(web, path);
      const name = path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
      return { name: `${name} ${version} (npm)`, license, folder, texts: findTexts(folder) };
    });
}

/** Grammars and themes in the page whose license isn't on our list. */
function findNotFitting(kind, source) {
  const folder = join(web, "node_modules/@shikijs", kind, "dist");
  const licenses = new Map();
  for (const { names, license } of readNotice(join(web, "node_modules", source, "NOTICE")).parts) {
    for (const name of names) licenses.set(name, license);
  }
  return globSync("*.mjs", { cwd: folder })
    .filter((file) => file !== "index.mjs" && !isOtherName(read(join(folder, file))))
    .map((file) => file.replace(".mjs", ""))
    .filter((name) => !leftOut[kind].includes(name) && !checkedByHand[kind].includes(name))
    .map((name) => ({ name, license: licenses.get(name) ?? "no license found" }))
    .filter(({ license }) => !fitting.includes(license));
}

/** Some files only give another name to a grammar, so they have no license of their own. */
function isOtherName(code) {
  return /^\/\*.*\*\/\nexport \{ default \} from '.*'$/.test(code);
}

/** Splits a NOTICE file into the part for each grammar or theme. */
function readNotice(file) {
  if (!existsSync(file)) return { start: "", parts: [] };
  const [start, ...texts] = read(file).split(/^=+\n(?=Files: )/m);
  const parts = texts.map((text) => {
    const [, files, license] = text.match(/^Files: ([^]*?)^License: .*\nSPDX: +(.*)$/m) ?? ["", "", ""];
    return { text, license, names: [...files.matchAll(/([\w-]+)\.json/g)].map(([, name]) => name) };
  });
  return { start, parts };
}

/** A NOTICE file without the parts about what we leave out. */
function withoutLeftOut(file) {
  const { start, parts } = readNotice(file);
  const isLeftOut = (name) => Object.values(leftOut).flat().includes(name);
  const kept = parts.filter(({ names }) => names.length === 0 || !names.every(isLeftOut));
  return [start, ...kept.map(({ text }) => text)].join(`${"=".repeat(80)}\n`).trim();
}

/** Reads a text file. */
function read(file) {
  return readFileSync(file, "utf8").replaceAll("\r\n", "\n").trim();
}

/**
 * The packages that Shiki has packed inside itself, with the version that we have.
 * The versions must be the same, or we would print the license of something else.
 */
function packedByShiki() {
  const about = (name) => {
    const file = join(web, "node_modules", name, "package.json");
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  };
  return ["@shikijs/langs", "@shikijs/themes", "@shikijs/engine-oniguruma"]
    .flatMap((name) => Object.entries(about(name).devDependencies ?? {}))
    .map(([name, version]) => ({ name, version: version.replace("^", ""), installed: about(name).version }));
}

/** The names of all packages that the code of the page imports. */
function importedPackages() {
  const names = new Set();
  for (const file of globSync("src/**/*.{ts,tsx}", { cwd: web })) {
    if (file.endsWith(".test.ts")) continue;
    const code = readFileSync(join(web, file), "utf8");
    for (const [, name] of code.matchAll(/(?:from|import)\s*\(?\s*"((?:@[^/"]+\/)?[^./"][^/"]*)/g)) names.add(name);
  }
  return names;
}

/** The license texts of a package. If there is no license file, the README can have one. */
function findTexts(folder) {
  if (!existsSync(folder)) return [];
  const files = readdirSync(folder);
  const textsOf = (pattern, reader) => files.filter((file) => pattern.test(file)).map((file) => reader(join(folder, file)));
  const licenses = textsOf(/licen[cs]e|^copying/i, read).filter(Boolean);
  if (licenses.length === 0) {
    licenses.push(...textsOf(/^readme/i, read).flatMap(licenseIn));
  }
  if (licenses.length === 0) return [];
  return [...licenses, ...textsOf(/^notice/i, withoutLeftOut)];
}

/** The part of a README with the license, if the full text is there. */
function licenseIn(readme) {
  const section = readme.match(/^#+ [^\n]*licen[cs]e[\s\S]*/im)?.[0] ?? "";
  return section.includes("Permission is hereby granted") ? [section] : [];
}

/** One package, as it is printed. */
function describe({ name, license, texts }) {
  return `${"=".repeat(80)}\n${name}\n${license}\n${"=".repeat(80)}\n\n${texts.join("\n\n")}\n`;
}
