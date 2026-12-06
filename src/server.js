import cron from "node-cron";
import app from "./app.js";
import { env } from "./config/env.js";
import { checkDatabase, pool } from "./config/db.js";
import { expireUnpaidOrders } from "./services/payments.js";

let server;

async function start() {
  try {
    await checkDatabase();
    server = app.listen(env.PORT, () => {
      console.log(
        [
          "ShopEase API started",
          `  Environment: ${env.NODE_ENV}`,
          `  Port: ${env.PORT}`,
          "  Database: connected",
          `  Auth: Better Auth (${env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? "Google OAuth enabled" : "email/password only"})`,
          `  Google callback: ${env.GOOGLE_CALLBACK_URL}`,
          `  Frontend origin: ${new URL(env.FRONTEND_URL).origin}`,
          `  Payments: SSLCommerz ${env.SSLCOMMERZ_IS_LIVE ? "LIVE" : "SANDBOX"}`,
          `  Docs: ${env.BACKEND_URL}/api/docs`,
        ].join("\n"),
      );
    });
    cron.schedule("* * * * *", async () => {
      try {
        const count = await expireUnpaidOrders();
        if (count) console.log(`Expired ${count} unpaid order(s).`);
      } catch (error) {
        console.error("Unpaid order expiry job failed:", error.message);
      }
    });
  } catch (error) {
    console.error(
      "ShopEase could not start. Check DATABASE_URL, migrations, and .env values:",
      error.message,
    );
    process.exitCode = 1;
    await pool.end();
  }
}

async function shutdown(signal) {
  console.log(`${signal} received; shutting down.`);
  if (server) {
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  } else {
    await pool.end();
    process.exit(0);
  }
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

if (process.env.NODE_ENV !== "test") await start();
