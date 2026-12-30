import assert from "node:assert/strict";
import { test } from "node:test";
import type { BranchDiff, ChangedFile } from "../shared/api.ts";
import { findFile } from "./useFiles.ts";

test("a comment follows a file to its new name, unless there is a file with the old name again", () => {
  const renamed = { path: "new.ts", oldPath: "old.ts" } as ChangedFile;
  const again = { path: "old.ts", oldPath: null } as ChangedFile;
  assert.equal(findFile({ files: [renamed] } as BranchDiff, "old.ts"), renamed);
  assert.equal(findFile({ files: [renamed, again] } as BranchDiff, "old.ts"), again);
});
