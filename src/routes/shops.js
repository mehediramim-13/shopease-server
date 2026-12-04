import { Router } from "express";
import { pool } from "../config/db.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendSuccess } from "../utils/response.js";
import { ApiError } from "../utils/ApiError.js";
import { pagination } from "../utils/pagination.js";
import { validate } from "../middlewares/validate.js";
import { z } from "zod";

export const shopsRouter = Router();

shopsRouter.get(
  "/:slug",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT sp.*,u.id AS user_id,u.is_active,
              (SELECT COALESCE(avg(r.rating),0) FROM reviews r JOIN products p ON p.id=r.product_id WHERE p.seller_id=sp.user_id) AS avg_rating,
              (SELECT count(*)::int FROM reviews r JOIN products p ON p.id=r.product_id WHERE p.seller_id=sp.user_id) AS review_count
       FROM seller_profiles sp JOIN "user" u ON u.id=sp.user_id
       WHERE sp.shop_slug=$1`,
      [req.params.slug],
    );
    if (!rows[0]) throw new ApiError(404, "Shop not found");
    return sendSuccess(res, rows[0]);
  }),
);

shopsRouter.get(
  "/:slug/products",
  validate({ query: z.object({ page: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().positive().max(100).optional() }) }),
  asyncHandler(async (req, res) => {
    const { page, limit, offset } = pagination(req.query);
    const { rows: shopRows } = await pool.query("SELECT user_id FROM seller_profiles WHERE shop_slug=$1", [req.params.slug]);
    if (!shopRows[0]) throw new ApiError(404, "Shop not found");
    const sellerId = shopRows[0].user_id;
    const { rows } = await pool.query(
      `SELECT p.*,c.name AS category_name,c.slug AS category_slug FROM products p JOIN categories c ON c.id=p.category_id
       WHERE p.seller_id=$1 AND p.is_active=true AND p.deleted_at IS NULL ORDER BY p.created_at DESC LIMIT $2 OFFSET $3`,
      [sellerId, limit, offset],
    );
    const { rows: countRows } = await pool.query(
      "SELECT count(*)::int AS total FROM products WHERE seller_id=$1 AND is_active=true AND deleted_at IS NULL",
      [sellerId],
    );
    return sendSuccess(res, rows, "Products loaded", 200, { page, limit, total: countRows[0].total });
  }),
);
