// Syntax-checks every .js/.mjs source file in the repository (excluding
// generated/vendored directories).
import { readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = new Set(["node_modules", ".git", "data", "coverage"]);

function collect(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) files.push(...collect(full));
    else if (entry.endsWith(".js") || entry.endsWith(".mjs")) files.push(full);
  }
  return files;
}

const files = collect(root).sort();
let failed = 0;
for (const file of files) {
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  } catch (error) {
    failed += 1;
    console.error(`Syntax check failed: ${relative(root, file)}`);
    console.error(String(error.stderr || error.message));
  }
}
if (failed > 0) {
  console.error(`${failed} file(s) failed syntax check.`);
  process.exit(1);
}
console.log(`Syntax-checked ${files.length} JavaScript file(s).`);
