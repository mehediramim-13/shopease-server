import rateLimit from "express-rate-limit";
import { env } from "../config/env.js";

const isDev = env.NODE_ENV === "development";

function buildRateLimiter({ windowMs, limit, message, keyGenerator, skip }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator,
    skip,
    handler: (req, res) => {
      const retryAfter = Math.ceil(windowMs / 1000);
      res.set("Retry-After", String(retryAfter));
      res.status(429).json({
        success: false,
        message,
        data: null,
        retryAfter,
      });
    },
  });
}

const authReadOnlyPaths = new Set(["/api/auth/get-session"]);

export const authRateLimit = buildRateLimiter({
  windowMs: isDev ? 60 * 1000 : 15 * 60 * 1000,
  limit: isDev ? 300 : 10,
  message: "Too many authentication attempts. Please try again later.",
  keyGenerator: (req) => req.ip ?? "unknown",
  skip: (req) => {
    if (isDev) return false;
    return authReadOnlyPaths.has(req.path);
  },
});

export const paymentRateLimit = buildRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  message: "Too many payment requests. Please try again later.",
});

export const uploadRateLimit = buildRateLimiter({
  windowMs: 60 * 1000,
  limit: 20,
  message: "Too many uploads, please try again shortly.",
});
