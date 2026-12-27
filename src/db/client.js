// SQLite connection helper using Node's built-in node:sqlite.
// Every query in the repository layer uses prepared statements and bound
// parameters. Foreign keys and WAL mode are enabled for file databases.

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { resolveDatabasePath } from "../config.js";

export function openDatabase(databasePath = process.env.DATABASE_PATH) {
  const path = resolveDatabasePath(databasePath);
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON;");
  if (path !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA busy_timeout = 5000;");
  }
  return db;
}

export function closeDatabase(db) {
  if (db && typeof db.close === "function") {
    db.close();
  }
}

export function withTransaction(db, work) {
  db.exec("BEGIN IMMEDIATE;");
  try {
    const result = work();
    db.exec("COMMIT;");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      // The transaction may already be closed after a failed commit.
    }
    throw error;
  }
}

export function lastInsertId(result) {
  return Number(result.lastInsertRowid);
}

export function nowIso(now = new Date()) {
  return new Date(now).toISOString();
}
