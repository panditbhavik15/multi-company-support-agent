// Idempotent seed for the initial tenant companies and default support settings.
// No user accounts or secrets are seeded. Register the first account through
// /register; it becomes the platform Super Admin.

import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config.js";
import { closeDatabase, openDatabase } from "./client.js";
import { runMigrations } from "./migrate.js";
import { findCompanyBySlug } from "./repositories/companies.js";

export const DEFAULT_COMPANIES = [
  {
    name: "HackerRank",
    slug: "hackerrank",
    domain: "hackerrank.com",
    supportEmail: "support@hackerrank.com",
    settings: {
      supportEmail: "support@hackerrank.com",
      timezone: "UTC",
      slaHours: 24,
      defaultPriority: "medium",
      autoAssign: false,
      welcomeMessage: "Welcome to HackerRank support.",
    },
  },
  {
    name: "Claude",
    slug: "claude",
    domain: "claude.ai",
    supportEmail: "support@anthropic.com",
    settings: {
      supportEmail: "support@anthropic.com",
      timezone: "UTC",
      slaHours: 24,
      defaultPriority: "medium",
      autoAssign: false,
      welcomeMessage: "Welcome to Claude support.",
    },
  },
  {
    name: "Visa",
    slug: "visa",
    domain: "visa.com",
    supportEmail: "support@visa.com",
    settings: {
      supportEmail: "support@visa.com",
      timezone: "UTC",
      slaHours: 12,
      defaultPriority: "high",
      autoAssign: false,
      welcomeMessage: "Welcome to Visa support.",
    },
  },
];

export function seedDatabase(db) {
  const created = [];
  const existing = [];
  for (const company of DEFAULT_COMPANIES) {
    if (findCompanyBySlug(db, company.slug)) {
      existing.push(company.slug);
      continue;
    }
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO companies
        (id, name, slug, domain, support_email, settings, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(
      randomUUID(),
      company.name,
      company.slug,
      company.domain,
      company.supportEmail,
      JSON.stringify(company.settings),
      now,
      now,
    );
    created.push(company.slug);
  }
  return { created, existing };
}

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isCli) {
  const config = loadConfig();
  const db = openDatabase(config.databasePath);
  try {
    runMigrations(db);
    const result = seedDatabase(db);
    console.log(
      JSON.stringify({
        event: "db_seed",
        database: config.databasePath,
        created: result.created,
        existing: result.existing,
      }),
    );
  } finally {
    closeDatabase(db);
  }
}
