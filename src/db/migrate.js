// Versioned SQL migration runner and CLI.
// Each migration runs once inside a transaction and is recorded in
// schema_migrations. Re-running is safe and applies only new files.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config.js";
import { closeDatabase, openDatabase } from "./client.js";

const migrationsDir = dirname(fileURLToPath(import.meta.url)) + "/migrations";

export function runMigrations(db, { directory = migrationsDir, now = () => new Date() } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  const applied = new Set(
    db.prepare("SELECT name FROM schema_migrations ORDER BY name").all().map((row) => row.name),
  );
  const files = readdirSync(directory)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  const newlyApplied = [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(join(directory, file), "utf8");
    db.exec("BEGIN IMMEDIATE;");
    try {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)").run(
        file,
        now().toISOString(),
      );
      db.exec("COMMIT;");
      newlyApplied.push(file);
    } catch (error) {
      try {
        db.exec("ROLLBACK;");
      } catch {
        // Ignore rollback errors after a failed statement.
      }
      throw new Error(`Migration ${file} failed: ${error.message}`, { cause: error });
    }
  }

  return {
    applied: [...applied, ...newlyApplied],
    newlyApplied,
  };
}

export function migrationStatus(db) {
  const applied = db
    .prepare("SELECT name, applied_at FROM schema_migrations ORDER BY name")
    .all();
  const files = readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  return { files, applied };
}

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isCli) {
  const config = loadConfig();
  const db = openDatabase(config.databasePath);
  try {
    const result = runMigrations(db);
    console.log(
      JSON.stringify({
        event: "db_migrate",
        database: config.databasePath,
        applied: result.applied,
        newlyApplied: result.newlyApplied,
      }),
    );
  } finally {
    closeDatabase(db);
  }
}
