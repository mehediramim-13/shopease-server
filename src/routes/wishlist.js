import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/authMiddleware.js";
import { pool } from "../config/db.js";
import { validate } from "../middlewares/validate.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendSuccess } from "../utils/response.js";

export const wishlistRouter = Router();
wishlistRouter.use(requireAuth);
const productSchema = z.object({ productId: z.string().uuid() });
const idSchema = z.object({ id: z.string().uuid() });

wishlistRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT w.id,p.* FROM wishlist_items w JOIN products p ON p.id=w.product_id
     WHERE w.user_id=$1 AND p.is_active=true AND p.deleted_at IS NULL ORDER BY w.created_at DESC`,
      [req.user.id],
    );
    return sendSuccess(res, rows);
  }),
);

wishlistRouter.post(
  "/",
  validate({ body: productSchema }),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `INSERT INTO wishlist_items(user_id,product_id)
     SELECT $1,id FROM products WHERE id=$2 AND is_active=true AND deleted_at IS NULL
     ON CONFLICT(user_id,product_id) DO NOTHING RETURNING *`,
      [req.user.id, req.body.productId],
    );
    if (!rows[0]) {
      const exists = await pool.query(
        "SELECT 1 FROM products WHERE id=$1 AND is_active=true AND deleted_at IS NULL",
        [req.body.productId],
      );
      if (!exists.rowCount) throw new ApiError(404, "Product not found");
      return sendSuccess(res, null, "Product is already in your wishlist");
    }
    return sendSuccess(res, rows[0], "Product added to wishlist", 201);
  }),
);

wishlistRouter.delete(
  "/:id",
  validate({ params: idSchema }),
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      "DELETE FROM wishlist_items WHERE id=$1 AND user_id=$2",
      [req.params.id, req.user.id],
    );
    if (!result.rowCount) throw new ApiError(404, "Wishlist item not found");
    return sendSuccess(res, null, "Product removed from wishlist");
  }),
);

wishlistRouter.post(
  "/:id/move-to-cart",
  validate({ params: idSchema }),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `SELECT w.product_id,p.stock_quantity,c.quantity AS cart_quantity FROM wishlist_items w
       JOIN products p ON p.id=w.product_id LEFT JOIN cart_items c ON c.user_id=w.user_id AND c.product_id=p.id
       WHERE w.id=$1 AND w.user_id=$2 AND p.is_active=true FOR UPDATE OF p`,
        [req.params.id, req.user.id],
      );
      const item = result.rows[0];
      if (!item)
        throw new ApiError(404, "Wishlist item or active product not found");
      const quantity = (item.cart_quantity ?? 0) + 1;
      if (quantity > item.stock_quantity)
        throw new ApiError(409, "Product is out of stock");
      await client.query(
        `INSERT INTO cart_items(user_id,product_id,quantity) VALUES($1,$2,$3)
       ON CONFLICT(user_id,product_id) DO UPDATE SET quantity=EXCLUDED.quantity`,
        [req.user.id, item.product_id, quantity],
      );
      await client.query("DELETE FROM wishlist_items WHERE id=$1", [
        req.params.id,
      ]);
      await client.query("COMMIT");
      return sendSuccess(res, null, "Product moved to cart");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }),
);
