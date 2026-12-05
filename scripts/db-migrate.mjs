import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import path from "node:path";
import postgres from "postgres";

// WARN: Requires the unpooled connection string — DDL statements break under a transaction-mode pooler (REQUIREMENTS.md § 6.).
const url = process.env.DATABASE_URL_UNPOOLED?.trim();

if (!url) {
  throw new Error("DATABASE_URL_UNPOOLED is required to run database migrations.");
}

const migrationsFolder = path.resolve(process.cwd(), "drizzle");
const sql = postgres(url, { max: 1 });

try {
  await migrate(drizzle(sql), { migrationsFolder });
  console.log("[db-migrate] Migrations applied successfully.");
} finally {
  await sql.end();
}
