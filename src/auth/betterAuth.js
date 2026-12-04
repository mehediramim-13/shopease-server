import { betterAuth } from "better-auth";
import { pool } from "../config/db.js";
import { env } from "../config/env.js";

const isDev = env.NODE_ENV === "development";

const googleConfigured = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const googleRedirectUri = `${env.BETTER_AUTH_URL}/api/auth/callback/google`;

if (isDev) {
  console.log("[auth] Google OAuth configured:", googleConfigured);
  console.log("[auth] Google redirect URI:", googleRedirectUri);
}

export const auth = betterAuth({
  database: pool,
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins: env.CORS_ORIGINS.split(",").map((origin) => origin.trim()),
  emailAndPassword: { enabled: true },
  socialProviders:
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? {
          google: {
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
          },
        }
      : {},
  user: {
    additionalFields: {
      role: {
        type: "string",
        required: false,
        defaultValue: "customer",
        input: false,
      },
      sellerStatus: {
        type: "string",
        required: false,
        defaultValue: "none",
        input: false,
        fieldName: "seller_status",
      },
      phone: { type: "string", required: false },
      avatar: { type: "string", required: false },
      isActive: {
        type: "boolean",
        required: false,
        defaultValue: true,
        input: false,
        fieldName: "is_active",
      },
    },
  },
  rateLimit: {
    enabled: true,
    window: isDev ? 60 : 15 * 60,
    max: isDev ? 300 : 10,
    customRules: {
      "/api/auth/get-session": { max: isDev ? 1000 : 100, window: 60 },
      "/sign-in/*": { max: isDev ? 300 : 10, window: 60 },
      "/sign-up/*": { max: isDev ? 300 : 10, window: 60 },
    },
  },
});
