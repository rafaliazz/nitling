#!/usr/bin/env node
// Starts the program from the package for this system. npm installs only the one that fits.
const { spawn } = require("node:child_process");

const system = `${process.platform}-${process.arch}`;
let program;
try {
  program = require.resolve(`@rafaliazz/nitling-${system}/nitling${process.platform === "win32" ? ".exe" : ""}`);
} catch {
  console.error(
    `npm has no Nitling program for this system (${system}), or left it out because of --omit=optional.\n` +
      "You can build it yourself: https://github.com/rafaliazz/nitling#get-it",
  );
  process.exit(1);
}

const child = spawn(program, process.argv.slice(2), { stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 1));
// Ctrl+C reaches the program too. Let it end first, so that its exit code is the one you get.
process.on("SIGINT", () => {});
process.on("SIGTERM", () => child.kill());
