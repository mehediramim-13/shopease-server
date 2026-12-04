import pg from "pg";
import { env } from "./env.js";
import { sslFor } from "./ssl.js";

const { Pool } = pg;
export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  ssl: sslFor(env.DATABASE_URL),
});
pool.on("error", (error) =>
  console.error("Unexpected PostgreSQL pool error:", error.message),
);

export async function checkDatabase() {
  const { rows } = await pool.query("SELECT NOW() AS connected_at");
  return rows[0].connected_at;
}
