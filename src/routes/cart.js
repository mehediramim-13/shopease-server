import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/authMiddleware.js";
import { pool } from "../config/db.js";
import { validate } from "../middlewares/validate.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendSuccess } from "../utils/response.js";
import { validateCoupon, getAppliedCoupon, computeDiscount } from "../services/coupons.js";

export const cartRouter = Router();
cartRouter.use(requireAuth);
const addSchema = z.object({
  productId: z.string().uuid(),
  quantity: z.coerce.number().int().positive().max(100),
});
const quantitySchema = z.object({
  quantity: z.coerce.number().int().positive().max(100),
});
const idParams = z.object({ id: z.string().uuid() });

cartRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT c.id,c.quantity,p.id AS product_id,p.title,p.slug,p.price,p.discount_price,p.stock_quantity,p.images,
            (COALESCE(p.discount_price,p.price)*c.quantity)::numeric(12,2) AS line_total
     FROM cart_items c JOIN products p ON p.id=c.product_id
     WHERE c.user_id=$1 AND p.is_active=true AND p.deleted_at IS NULL ORDER BY c.created_at`,
      [req.user.id],
    );
    const subtotalCents = rows.reduce(
      (sum, item) =>
        sum +
        Math.round(Number(item.discount_price ?? item.price) * 100) *
          item.quantity,
      0,
    );
    return sendSuccess(res, {
      items: rows,
      subtotal: (subtotalCents / 100).toFixed(2),
    });
  }),
);

cartRouter.post(
  "/",
  validate({ body: addSchema }),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const product = await client.query(
        "SELECT stock_quantity FROM products WHERE id=$1 AND is_active=true AND deleted_at IS NULL FOR UPDATE",
        [req.body.productId],
      );
      if (!product.rows[0]) throw new ApiError(404, "Product not found");
      const existing = await client.query(
        "SELECT quantity FROM cart_items WHERE user_id=$1 AND product_id=$2",
        [req.user.id, req.body.productId],
      );
      const nextQuantity =
        (existing.rows[0]?.quantity ?? 0) + req.body.quantity;
      if (nextQuantity > product.rows[0].stock_quantity)
        throw new ApiError(
          409,
          `Only ${product.rows[0].stock_quantity} item(s) are available`,
        );
      const { rows } = await client.query(
        `INSERT INTO cart_items(user_id,product_id,quantity) VALUES($1,$2,$3)
       ON CONFLICT(user_id,product_id) DO UPDATE SET quantity=EXCLUDED.quantity RETURNING *`,
        [req.user.id, req.body.productId, nextQuantity],
      );
      await client.query("COMMIT");
      return sendSuccess(res, rows[0], "Cart updated", 201);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }),
);

cartRouter.patch(
  "/:id",
  validate({ params: idParams, body: quantitySchema }),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE cart_items c SET quantity=$3 FROM products p
     WHERE c.id=$1 AND c.user_id=$2 AND p.id=c.product_id AND p.stock_quantity >= $3
     RETURNING c.*`,
      [req.params.id, req.user.id, req.body.quantity],
    );
    if (!rows[0])
      throw new ApiError(
        409,
        "Cart item not found or requested quantity exceeds stock",
      );
    return sendSuccess(res, rows[0], "Cart quantity updated");
  }),
);

cartRouter.delete(
  "/:id",
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      "DELETE FROM cart_items WHERE id=$1 AND user_id=$2",
      [req.params.id, req.user.id],
    );
    if (!result.rowCount) throw new ApiError(404, "Cart item not found");
    return sendSuccess(res, null, "Cart item removed");
  }),
);

cartRouter.delete(
  "/",
  asyncHandler(async (req, res) => {
    await pool.query("DELETE FROM cart_items WHERE user_id=$1", [req.user.id]);
    return sendSuccess(res, null, "Cart cleared");
  }),
);

cartRouter.post(
  "/coupon",
  validate({ body: z.object({ code: z.string().min(1).max(50) }) }),
  asyncHandler(async (req, res) => {
    // compute subtotal
    const { rows } = await pool.query(
      `SELECT COALESCE(sum(COALESCE(p.discount_price,p.price)*c.quantity),0)::numeric(12,2) AS subtotal
       FROM cart_items c JOIN products p ON p.id=c.product_id WHERE c.user_id=$1`,
      [req.user.id],
    );
    const subtotal = rows[0].subtotal;
    const coupon = await validateCoupon(req.body.code, req.user.id, subtotal);
    await pool.query(
      "INSERT INTO user_cart_coupons(user_id,coupon_id,applied_at) VALUES($1,$2,now()) ON CONFLICT(user_id) DO UPDATE SET coupon_id=EXCLUDED.coupon_id,applied_at=now()",
      [req.user.id, coupon.id],
    );
    const discount = computeDiscount(coupon, subtotal);
    return sendSuccess(res, { coupon: { code: coupon.code, type: coupon.type, value: coupon.value }, discount }, "Coupon applied");
  }),
);

cartRouter.delete(
  "/coupon",
  asyncHandler(async (req, res) => {
    await pool.query("DELETE FROM user_cart_coupons WHERE user_id=$1", [req.user.id]);
    return sendSuccess(res, null, "Coupon removed");
  }),
);
