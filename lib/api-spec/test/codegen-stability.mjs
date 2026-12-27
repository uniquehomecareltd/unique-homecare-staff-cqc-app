import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const specDir = fileURLToPath(new URL("../", import.meta.url));
const generatedDirs = [
  "../api-zod/src/generated",
  "../api-client-react/src/generated",
];

function snapshot() {
  const files = {};
  for (const directory of generatedDirs) {
    const root = path.resolve(specDir, directory);
    for (const name of readdirSync(root, { recursive: true }).sort()) {
      const filename = path.join(root, name);
      // Orval generates TypeScript files, including nested model directories.
      if (!name.endsWith(".ts")) continue;
      files[`${directory}/${name}`] = createHash("sha256")
        .update(readFileSync(filename))
        .digest("hex");
    }
  }
  return files;
}

const before = snapshot();
// Runs clean full generation, temporal/behavioral tests and consumer typechecks.
execFileSync("pnpm", ["run", "codegen"], { cwd: specDir, stdio: "inherit" });
assert.deepEqual(
  snapshot(),
  before,
  "Regeneration changed the checked-in API output. Run codegen and commit its output before running codegen:check.",
);
console.log("Full API regeneration is byte-for-byte stable.");