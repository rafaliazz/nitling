import assert from "node:assert/strict";
import { test } from "node:test";
import { codeAddress, readPlace } from "./place.ts";

test("an address leads back to the same branch, file and line", () => {
  for (const path of ["src/a.ts", "-e", "my file:12", "日本/ü#?%.txt", ""]) {
    for (const line of path ? [0, 7] : [0]) {
      assert.deepEqual(readPlace(codeAddress("app-one", path, line)), {
        id: "app-one",
        inCode: true,
        path,
        line,
      });
    }
  }
  assert.deepEqual(readPlace("#app-one"), { id: "app-one", inCode: false, path: "", line: 0 });
  assert.equal(readPlace("#app-one/code/50%").path, "50%");
});
