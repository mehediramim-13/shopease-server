import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

// dotenv reads only the current working directory by default. The credentials
// live in the workspace root, so fall back to it when running from a subfolder.
const configDir = path.dirname(fileURLToPath(import.meta.url));
dotenv.config();
if (!process.env.DATABASE_URL) {
  dotenv.config({ path: path.resolve(configDir, "../../../.env") });
}

const booleanFromString = z.preprocess(
  (value) =>
    typeof value === "string" ? value.toLowerCase() === "true" : value,
  z.boolean(),
);
const postgresUrl = z
  .string()
  .url()
  .refine(
    (value) => ["postgres:", "postgresql:"].includes(new URL(value).protocol),
    {
      message: "must be a PostgreSQL connection URL",
    },
  );
const corsOrigins = z
  .string()
  .min(1)
  .refine(
    (value) =>
      value.split(",").every((origin) => {
        try {
          return ["http:", "https:"].includes(new URL(origin.trim()).protocol);
        } catch {
          return false;
        }
      }),
    { message: "must be a comma-separated list of http(s) origins" },
  );

const schema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  BACKEND_URL: z.string().url(),
  FRONTEND_URL: z.string().url(),
  CORS_ORIGINS: corsOrigins,
  BETTER_AUTH_COOKIE_SAME_SITE: z.enum(["lax", "none"]).default("lax"),
  DATABASE_URL: postgresUrl,
  DIRECT_URL: postgresUrl,
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),
  SUPABASE_STORAGE_BUCKET: z.string().default("product-images"),
  BETTER_AUTH_SECRET: z.string().min(32, "must contain at least 32 characters"),
  BETTER_AUTH_URL: z.string().url(),
  GOOGLE_CALLBACK_URL: z.string().url().optional(),
  GOOGLE_CLIENT_ID: z.string().min(1).optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional().default(""),
  SSLCOMMERZ_STORE_ID: z.string().min(1),
  SSLCOMMERZ_STORE_PASSWORD: z.string().min(1),
  SSLCOMMERZ_IS_LIVE: booleanFromString.pipe(z.literal(false)).default(false),
  SSLCOMMERZ_SUCCESS_URL: z.string().url(),
  SSLCOMMERZ_FAIL_URL: z.string().url(),
  SSLCOMMERZ_CANCEL_URL: z.string().url(),
  SSLCOMMERZ_IPN_URL: z.string().url(),
  PAYMENT_TIMEOUT_MINUTES: z.coerce.number().int().positive().default(30),
  SHIPPING_FEE_INSIDE_DHAKA: z.coerce.number().nonnegative().default(80),
  SHIPPING_FEE_OUTSIDE_DHAKA: z.coerce.number().nonnegative().default(120),
  LOW_STOCK_DEFAULT_THRESHOLD: z.coerce.number().int().nonnegative().default(5),
  CURRENCY: z.string().length(3).default("BDT"),
  IMAGEBB_API_KEY: z.string().min(1).optional(),
  SELLER_AUTO_APPROVE: booleanFromString.default(false),
  PRODUCT_APPROVAL_REQUIRED: booleanFromString.default(false),
  ADMIN_EMAIL: z.string().email(),
  ADMIN_PASSWORD: z.string().min(12),
  ADMIN_NAME: z.string().min(1).default("ShopEase Admin"),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map(
    ({ path, message }) => `  - ${path.join(".")}: ${message}`,
  );
  console.error(
    `ShopEase configuration is invalid. Fix these .env values:\n${issues.join("\n")}`,
  );
  process.exit(1);
}

const expectedGoogleCallbackUrl = new URL(
  "/api/auth/callback/google",
  parsed.data.BETTER_AUTH_URL,
).toString();

if (
  Boolean(parsed.data.GOOGLE_CLIENT_ID) !==
  Boolean(parsed.data.GOOGLE_CLIENT_SECRET)
) {
  console.error(
    "ShopEase configuration is invalid. GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must both be set.",
  );
  process.exit(1);
}

if (
  parsed.data.GOOGLE_CALLBACK_URL &&
  parsed.data.GOOGLE_CALLBACK_URL !== expectedGoogleCallbackUrl
) {
  console.error(
    `ShopEase configuration is invalid. GOOGLE_CALLBACK_URL must exactly match ${expectedGoogleCallbackUrl}.`,
  );
  process.exit(1);
}

export const env = Object.freeze({
  ...parsed.data,
  GOOGLE_CALLBACK_URL: parsed.data.GOOGLE_CALLBACK_URL ?? expectedGoogleCallbackUrl,
});
