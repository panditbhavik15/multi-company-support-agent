// Cross-platform test runner: finds every *.test.mjs under tests/ and runs
// them with Node's built-in test runner.
import { readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const testsDir = join(root, "tests");

function collect(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) files.push(...collect(full));
    else if (entry.endsWith(".test.mjs")) files.push(relative(root, full).replace(/\\/g, "/"));
  }
  return files;
}

const files = collect(testsDir).sort();
if (files.length === 0) {
  console.error("No test files found under tests/.");
  process.exit(1);
}
console.log(`Running ${files.length} test file(s) with node --test...`);
const result = spawnSync(process.execPath, ["--test", ...files], {
  cwd: root,
  stdio: "inherit",
});
process.exit(result.status ?? 1);
