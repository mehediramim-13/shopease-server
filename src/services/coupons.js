import { pool } from "../config/db.js";
import { ApiError } from "../utils/ApiError.js";

export async function getAppliedCoupon(userId) {
  const { rows } = await pool.query(
    `SELECT c.* FROM user_cart_coupons ucc JOIN coupons c ON c.id=ucc.coupon_id WHERE ucc.user_id=$1`,
    [userId],
  );
  return rows[0] || null;
}

export async function validateCoupon(code, userId, subtotal) {
  const { rows } = await pool.query("SELECT * FROM coupons WHERE upper(code)=upper($1)", [code]);
  const coupon = rows[0];
  if (!coupon) throw new ApiError(404, "Coupon not found");
  if (!coupon.is_active) throw new ApiError(400, "Coupon is inactive");
  const now = new Date();
  if (coupon.starts_at && now < new Date(coupon.starts_at)) throw new ApiError(400, "Coupon not yet valid");
  if (coupon.expires_at && now > new Date(coupon.expires_at)) throw new ApiError(400, "Coupon expired");
  if (Number(subtotal) < Number(coupon.min_order)) throw new ApiError(400, "Order does not meet minimum");
  if (coupon.usage_limit != null) {
    const { rows: u } = await pool.query("SELECT count(*)::int AS c FROM coupon_redemptions WHERE coupon_id=$1", [coupon.id]);
    if (u[0].c >= coupon.usage_limit) throw new ApiError(400, "Coupon usage limit reached");
  }
  const { rows: pu } = await pool.query("SELECT count(*)::int AS c FROM coupon_redemptions WHERE coupon_id=$1 AND user_id=$2", [coupon.id, userId]);
  if (pu[0].c >= coupon.per_user_limit) throw new ApiError(400, "You have already used this coupon");
  return coupon;
}

export function computeDiscount(coupon, subtotal) {
  if (!coupon) return 0;
  let discount = 0;
  if (coupon.type === "percent") discount = (Number(subtotal) * Number(coupon.value)) / 100;
  else discount = Number(coupon.value);
  if (coupon.max_discount != null) discount = Math.min(discount, Number(coupon.max_discount));
  discount = Math.min(discount, Number(subtotal));
  return Number(discount.toFixed(2));
}
