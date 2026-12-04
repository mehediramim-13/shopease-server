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
  const { rows } = await pool.query("SELECT * FROM coupons ORDER BY created_at DESC");
  return sendSuccess(res, rows);
}));

router.post("/", validate({ body: z.object({
  code: z.string().min(1).max(50),
  type: z.enum(["percent","fixed"]),
  value: z.coerce.number().nonnegative(),
  minOrder: z.coerce.number().nonnegative().optional(),
  maxDiscount: z.coerce.number().nonnegative().optional(),
  usageLimit: z.coerce.number().int().positive().optional(),
  perUserLimit: z.coerce.number().int().positive().optional(),
  startsAt: z.string().datetime().optional(),
  expiresAt: z.string().datetime().optional(),
  isActive: z.boolean().optional(),
}) }), asyncHandler(async (req, res) => {
  const b = req.body;
  const { rows } = await pool.query(
    `INSERT INTO coupons(code,type,value,min_order,max_discount,usage_limit,per_user_limit,starts_at,expires_at,is_active)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [b.code, b.type, b.value, b.minOrder ?? 0, b.maxDiscount ?? null, b.usageLimit ?? null, b.perUserLimit ?? 1, b.startsAt ?? null, b.expiresAt ?? null, b.isActive ?? true],
  );
  return sendSuccess(res, rows[0], "Coupon created", 201);
}));

router.patch("/:id", validate({ params: uuidParam, body: z.object({
  code: z.string().min(1).max(50).optional(),
  type: z.enum(["percent","fixed"]).optional(),
  value: z.coerce.number().nonnegative().optional(),
  minOrder: z.coerce.number().nonnegative().optional(),
  maxDiscount: z.coerce.number().nonnegative().nullable().optional(),
  usageLimit: z.coerce.number().int().positive().nullable().optional(),
  perUserLimit: z.coerce.number().int().positive().optional(),
  startsAt: z.string().datetime().nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  isActive: z.boolean().optional(),
}) }), asyncHandler(async (req, res) => {
  const b = req.body;
  const cur = await pool.query("SELECT * FROM coupons WHERE id=$1", [req.params.id]);
  if (!cur.rows[0]) throw new ApiError(404, "Coupon not found");
  const { rows } = await pool.query(
    `UPDATE coupons SET code=$2,type=$3,value=$4,min_order=$5,max_discount=$6,usage_limit=$7,per_user_limit=$8,starts_at=$9,expires_at=$10,is_active=$11,updated_at=now() WHERE id=$1 RETURNING *`,
    [req.params.id, b.code ?? cur.rows[0].code, b.type ?? cur.rows[0].type, b.value ?? cur.rows[0].value, b.minOrder ?? cur.rows[0].min_order, b.maxDiscount !== undefined ? b.maxDiscount : cur.rows[0].max_discount, b.usageLimit !== undefined ? b.usageLimit : cur.rows[0].usage_limit, b.perUserLimit ?? cur.rows[0].per_user_limit, b.startsAt !== undefined ? b.startsAt : cur.rows[0].starts_at, b.expiresAt !== undefined ? b.expiresAt : cur.rows[0].expires_at, b.isActive ?? cur.rows[0].is_active],
  );
  return sendSuccess(res, rows[0], "Coupon updated");
}));

router.delete("/:id", validate({ params: uuidParam }), asyncHandler(async (req, res) => {
  const { rowCount } = await pool.query("DELETE FROM coupons WHERE id=$1", [req.params.id]);
  if (!rowCount) throw new ApiError(404, "Coupon not found");
  return sendSuccess(res, null, "Coupon deleted");
}));

export const couponsRouter = router;
