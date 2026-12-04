import pg from "pg";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { env } from "../../src/config/env.js";
import { sslFor } from "../../src/config/ssl.js";

if (env.NODE_ENV === "production") {
  console.error("Refusing to reset a production database.");
  process.exit(1);
}
const { Client } = pg;
const client = new Client({
  connectionString: env.DIRECT_URL,
  ssl: sslFor(env.DIRECT_URL),
});
try {
  await client.connect();
  await client.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  const here = path.dirname(fileURLToPath(import.meta.url));
  execFileSync(process.execPath, [path.join(here, "migrate.js")], {
    stdio: "inherit",
    env: process.env,
  });
  execFileSync(process.execPath, [path.join(here, "seed.js")], {
    stdio: "inherit",
    env: process.env,
  });
  console.log("Development database reset, migrated, and seeded.");
} finally {
  await client.end();
}
