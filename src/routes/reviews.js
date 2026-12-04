import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/authMiddleware.js";
import { pool } from "../config/db.js";
import { validate } from "../middlewares/validate.js";
import { reviewSchema } from "../validators/schemas.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendSuccess } from "../utils/response.js";

export const reviewsRouter = Router();
reviewsRouter.use(requireAuth);

reviewsRouter.post(
  "/",
  requireAuth,
  validate({ body: reviewSchema }),
  asyncHandler(async (req, res) => {
    const {
      product_id: productId,
      order_id: orderId,
      rating,
      comment,
    } = req.body;
    const eligible = await pool.query(
      `SELECT 1 FROM orders o JOIN order_items oi ON oi.order_id=o.id
     WHERE o.id=$1 AND o.user_id=$2 AND o.status='delivered' AND oi.product_id=$3 AND oi.item_status='delivered'`,
      [orderId, req.user.id, productId],
    );
    if (!eligible.rowCount)
      throw new ApiError(
        403,
        "Reviews are allowed only for products delivered to you",
      );
    try {
      const { rows } = await pool.query(
        "INSERT INTO reviews(product_id,user_id,order_id,rating,comment) VALUES($1,$2,$3,$4,$5) RETURNING *",
        [productId, req.user.id, orderId, rating, comment ?? null],
      );
      return sendSuccess(res, rows[0], "Review submitted", 201);
    } catch (error) {
      if (error.code === "23505")
        throw new ApiError(409, "You have already reviewed this product");
      throw error;
    }
  }),
);

reviewsRouter.patch(
  "/:id",
  validate({ params: z.object({ id: z.string().uuid() }), body: z.object({ rating: z.coerce.number().int().min(1).max(5).optional(), comment: z.string().max(2000).optional() }) }),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      "UPDATE reviews SET rating=COALESCE($2,rating),comment=COALESCE($3,comment) WHERE id=$1 AND user_id=$4 RETURNING *",
      [req.params.id, req.body.rating, req.body.comment, req.user.id],
    );
    if (!rows[0]) throw new ApiError(404, "Review not found");
    return sendSuccess(res, rows[0], "Review updated");
  }),
);

reviewsRouter.delete(
  "/:id",
  validate({ params: z.object({ id: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const { rowCount } = await pool.query("DELETE FROM reviews WHERE id=$1 AND user_id=$2", [req.params.id, req.user.id]);
    if (!rowCount) throw new ApiError(404, "Review not found");
    return sendSuccess(res, null, "Review deleted");
  }),
);
