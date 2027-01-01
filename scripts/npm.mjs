/**
 * Makes a folder for every npm package, for `npm pack`. It uses the unpacked files of a release, so npm gets
 * the same programs as GitHub: node scripts/npm.mjs <folder with the unpacked files> <new folder>
 */

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Our name for a system, and the one that Node has for it. */
const systems = {
  "windows-x64": "win32-x64",
  "linux-x64": "linux-x64",
  "macos-arm64": "darwin-arm64",
  "macos-x64": "darwin-x64",
};
const licenses = ["LICENSE", "THIRD-PARTY-LICENSES.txt", "RUST-LIBRARY-LICENSES.html"];

const [releases, packages] = process.argv.slice(2);
const project = join(import.meta.dirname, "..");
const version = readFileSync(join(project, "Cargo.toml"), "utf8").match(/^version = "(.+)"/m)[1];

/** Writes one package: its package.json and the files in it. The folder has the name without the scope. */
function write(name, files, more) {
  const folder = join(packages, name.split("/").at(-1));
  mkdirSync(folder, { recursive: true });
  for (const file of files) copyFileSync(file, join(folder, file.split(/[\\/]/).at(-1)));
  const about = {
    name,
    version,
    description: "Review the branches of your coding agents on a page on your own computer.",
    license: "MIT",
    homepage: "https://github.com/rafaliazz/nitling#readme",
    // npm only accepts a package from the release workflow when this is exactly our repository.
    repository: { type: "git", url: "git+https://github.com/rafaliazz/nitling.git" },
    ...more,
  };
  writeFileSync(join(folder, "package.json"), `${JSON.stringify(about, null, 2)}\n`);
}

const programs = {};
for (const [ours, nodes] of Object.entries(systems)) {
  const release = join(releases, `nitling-${version}-${ours}`);
  const [os, cpu] = nodes.split("-");
  const program = os === "win32" ? "nitling.exe" : "nitling";
  const files = [program, ...licenses].map((file) => join(release, file));
  // npm refused the name nitling-win32-x64 as spam, so these are in the scope of our account.
  const name = `@rafaliazz/nitling-${nodes}`;
  write(name, [...files, join(project, "npm/program/README.md")], {
    description: `The program of Nitling for ${ours}. Don't install it yourself, run: npx nitling setup`,
    os: [os],
    cpu: [cpu],
    // npm makes a package with a scope private by default.
    publishConfig: { access: "public" },
  });
  programs[name] = version;
}
const files = ["npm/nitling.js", "npm/README.md", "LICENSE"].map((file) => join(project, file));
write("nitling", files, { bin: { nitling: "nitling.js" }, optionalDependencies: programs });
