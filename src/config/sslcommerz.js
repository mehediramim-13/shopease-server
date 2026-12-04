import { env } from "./env.js";

export const sslcommerzBaseUrl = env.SSLCOMMERZ_IS_LIVE
  ? "https://securepay.sslcommerz.com"
  : "https://sandbox.sslcommerz.com";
export const paymentMode = env.SSLCOMMERZ_IS_LIVE ? "live" : "sandbox";
