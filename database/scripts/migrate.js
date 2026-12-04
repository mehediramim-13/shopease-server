import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { env } from "../../src/config/env.js";
import { sslFor } from "../../src/config/ssl.js";

const { Client } = pg;
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../migrations",
);
const client = new Client({
  connectionString: env.DIRECT_URL,
  ssl: sslFor(env.DIRECT_URL),
});

try {
  await client.connect();
  await client.query("SELECT pg_advisory_lock(72100421)");
  await client.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
  );
  const files = (await readdir(root))
    .filter((file) => file.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const already = await client.query(
      "SELECT 1 FROM schema_migrations WHERE name = $1",
      [file],
    );
    if (already.rowCount) continue;
    await client.query("BEGIN");
    try {
      await client.query(await readFile(path.join(root, file), "utf8"));
      await client.query("INSERT INTO schema_migrations(name) VALUES($1)", [
        file,
      ]);
      await client.query("COMMIT");
      console.log(`Applied ${file}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }
  console.log("Database migrations are up to date.");
} catch (error) {
  console.error("Migration failed:", error.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
