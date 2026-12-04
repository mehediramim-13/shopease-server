import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword } from "better-auth/crypto";
import { env } from "../../src/config/env.js";
import { pool } from "../../src/config/db.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const sqlDir = path.resolve(here, "../seeds/sql");

async function seedAdmin(client) {
  const email = env.ADMIN_EMAIL.toLowerCase();
  const password = await hashPassword(env.ADMIN_PASSWORD);
  await client.query(
    `INSERT INTO "user"(id, name, email, "emailVerified", role, seller_status, is_active)
     VALUES($1, $2, $3, true, 'admin', 'none', true)
     ON CONFLICT(email) DO UPDATE SET name = EXCLUDED.name, role = 'admin', is_active = true`,
    ["seed_admin", env.ADMIN_NAME, email],
  );
  const { rows } = await client.query(
    'SELECT id FROM "user" WHERE lower(email) = lower($1)',
    [email],
  );
  await client.query(
    `INSERT INTO account(id, "accountId", "providerId", "userId", password)
     VALUES('seed_account_admin', $1, 'credential', $1, $2)
     ON CONFLICT(id) DO UPDATE SET
       password = EXCLUDED.password,
       "userId" = EXCLUDED."userId",
       "accountId" = EXCLUDED."accountId"`,
    [rows[0].id, password],
  );
}

async function seedAll() {
  const client = await pool.connect();
  try {
    await seedAdmin(client);
    const files = (await readdir(sqlDir))
      .filter((file) => file.endsWith(".sql"))
      .sort();
    for (const file of files) {
      await client.query("BEGIN");
      try {
        await client.query(await readFile(path.join(sqlDir, file), "utf8"));
        await client.query("COMMIT");
        console.log(`Seeded ${file}`);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
    const { rows } = await client.query(`
      SELECT
        (SELECT count(*)::int FROM categories) AS categories,
        (SELECT count(*)::int FROM products) AS products,
        (SELECT count(*)::int FROM "user") AS users,
        (SELECT count(*)::int FROM reviews) AS reviews
    `);
    console.log(
      `Seed complete: ${rows[0].categories} categories, ${rows[0].products} products, ` +
        `${rows[0].users} users, ${rows[0].reviews} reviews.`,
    );
  } finally {
    client.release();
  }
}

try {
  await seedAll();
} catch (error) {
  console.error("Seeding failed:", error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
