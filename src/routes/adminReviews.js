import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/authMiddleware.js";
import { pool } from "../config/db.js";
import { validate } from "../middlewares/validate.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendSuccess } from "../utils/response.js";
import { ApiError } from "../utils/ApiError.js";
import { uuidParam } from "../validators/schemas.js";

const router = Router();
router.use(requireAuth, requireRole("admin"));

router.get("/", asyncHandler(async (_req, res) => {
  const { rows } = await pool.query(
    "SELECT r.*,p.title AS product_title,u.name AS customer_name FROM reviews r JOIN products p ON p.id=r.product_id JOIN \"user\" u ON u.id=r.user_id ORDER BY r.created_at DESC LIMIT 200",
  );
  return sendSuccess(res, rows);
}));

router.patch("/:id", validate({ params: uuidParam, body: z.object({ hidden: z.boolean() }) }), asyncHandler(async (req, res) => {
  const { rows } = await pool.query("UPDATE reviews SET is_hidden=$2 WHERE id=$1 RETURNING *", [req.params.id, req.body.hidden]);
  if (!rows[0]) throw new ApiError(404, "Review not found");
  return sendSuccess(res, rows[0], "Review updated");
}));

router.delete("/:id", validate({ params: uuidParam }), asyncHandler(async (req, res) => {
  const { rowCount } = await pool.query("DELETE FROM reviews WHERE id=$1", [req.params.id]);
  if (!rowCount) throw new ApiError(404, "Review not found");
  return sendSuccess(res, null, "Review deleted");
}));

export const adminReviewsRouter = router;
