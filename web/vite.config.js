/** How the page is built. `esnext` has to stay: an older target breaks `light-dark()` in the styles. */

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { leftOut } from "./leftOut.js";

export default defineConfig({
  plugins: [react(), leaveOut()],
  build: { chunkSizeWarningLimit: 1100, target: "esnext" },
});

// Their licenses don't fit, or they have none. An empty one keeps the page and the grammars that include it working.
function leaveOut() {
  const notSeen = new Set(Object.values(leftOut).flat());
  return {
    name: "leave-out",
    load(id) {
      const [, kind, name] = id.match(/@shikijs\/(langs|themes)\/dist\/(.+)\.mjs$/) ?? [];
      if (!leftOut[kind]?.includes(name)) return null;
      notSeen.delete(name);
      const grammar = [{ name, scopeName: `source.${name}`, patterns: [], repository: {} }];
      const theme = { name, type: "dark", colors: {}, tokenColors: [] };
      return `export default ${JSON.stringify(kind === "langs" ? grammar : theme)}`;
    },
    buildEnd(problem) {
      if (!problem && notSeen.size > 0) this.error(`Not found, so not left out: ${[...notSeen].join(", ")}`);
    },
  };
}
