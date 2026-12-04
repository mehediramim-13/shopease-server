import { env } from "./env.js";

export const SHIPPING_FEES = Object.freeze({
  insideDhaka: env.SHIPPING_FEE_INSIDE_DHAKA,
  outsideDhaka: env.SHIPPING_FEE_OUTSIDE_DHAKA,
});
export const PAYMENT_METHODS = Object.freeze(["cod", "bkash", "nagad", "card", "visa", "mastercard", "test_mobile"]);
export const ORDER_STATUSES = Object.freeze([
  "placed",
  "confirmed",
  "packed",
  "shipped",
  "delivered",
  "cancelled",
]);
export const ONLINE_PAYMENT_METHODS = Object.freeze(["bkash", "nagad", "card"]);
