import { loadConfig } from "../config.js";
import { closeDatabase, openDatabase } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { seedDatabase } from "../db/seed.js";
import { createLogger } from "../observability/logger.js";
import { createApp } from "./app.js";

const config = loadConfig();
const logger = createLogger({ level: config.logLevel });
const db = openDatabase(config.databasePath);

try {
  const migrations = runMigrations(db);
  if (migrations.newlyApplied.length > 0) {
    logger.info("db_migrations_applied", { migrations: migrations.newlyApplied });
  }
  const seeded = seedDatabase(db);
  if (seeded.created.length > 0) {
    logger.info("db_seed_applied", { companies: seeded.created });
  }
} catch (error) {
  logger.error("startup_database_failed", { message: error.message });
  closeDatabase(db);
  process.exit(1);
}

const server = createApp({ db, config, logger });

server.listen(config.port, config.host, () => {
  logger.info("server_started", {
    host: config.host,
    port: config.port,
    databasePath: config.databasePath,
    environment: config.nodeEnv,
  });
});

function shutdown(signal) {
  logger.info("server_stopping", { signal });
  server.close(() => {
    closeDatabase(db);
    process.exit(0);
  });
  setTimeout(() => {
    closeDatabase(db);
    process.exit(1);
  }, 5000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
