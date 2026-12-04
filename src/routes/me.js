import { Router } from "express";
import { z } from "zod";
import { pool } from "../config/db.js";
import { requireAuth } from "../auth/authMiddleware.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendSuccess } from "../utils/response.js";
import { ApiError } from "../utils/ApiError.js";
import { validate } from "../middlewares/validate.js";
import { addressSchema, uuidParam } from "../validators/schemas.js";
import { shippingFeeForDistrict } from "../services/shipping.js";

export const meRouter = Router();
meRouter.use(requireAuth);

meRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT u.id,u.name,u.email,u.role,u.seller_status AS "sellerStatus",u.phone,u.avatar,u.is_active AS "isActive",u."createdAt",
              sp.shop_name AS "shopName",sp.shop_slug AS "shopSlug",sp.description AS "shopDescription",sp.phone AS "shopPhone",
              sp.address AS "shopAddress",sp.district AS "shopDistrict",sp.logo_url AS "logoUrl",sp.banner_url AS "bannerUrl"
       FROM "user" u LEFT JOIN seller_profiles sp ON sp.user_id=u.id WHERE u.id=$1`,
      [req.user.id],
    );
    return sendSuccess(res, rows[0], "Profile loaded");
  }),
);

meRouter.patch(
  "/",
  asyncHandler(async (req, res) => {
    const allowedHosts = (process.env.SUPABASE_URL ? [new URL(process.env.SUPABASE_URL).host] : []).concat(["i.ibb.co", "ibb.co"]);
    const imageSchema = z.string().url().max(500).refine((u) => {
      try { return allowedHosts.includes(new URL(u).host); } catch { return false; }
    }, "Image URL must be from an allowed host");
    const schema = z
      .object({
        name: z.string().min(2).max(120).optional(),
        phone: z.string().min(7).max(24).optional(),
        avatar: z.string().url().max(500).optional(),
        image: imageSchema.optional(),
      })
      .strict();
    const input = schema.parse(req.body);
    const avatar = input.image ?? input.avatar;
    const { rows } = await pool.query(
      `UPDATE "user" SET name=COALESCE($2,name),phone=COALESCE($3,phone),avatar=COALESCE($4,avatar)
     WHERE id=$1 RETURNING id,name,email,role,seller_status,phone,avatar`,
      [req.user.id, input.name, input.phone, avatar],
    );
    return sendSuccess(res, rows[0], "Profile updated");
  }),
);

meRouter.get(
  "/addresses",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      "SELECT * FROM addresses WHERE user_id=$1 ORDER BY is_default DESC,created_at DESC",
      [req.user.id],
    );
    return sendSuccess(res, rows);
  }),
);

meRouter.post(
  "/addresses",
  validate({ body: addressSchema }),
  asyncHandler(async (req, res) => {
    const input = req.body;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (input.is_default)
        await client.query(
          "UPDATE addresses SET is_default=false WHERE user_id=$1",
          [req.user.id],
        );
      const { rows } = await client.query(
        `INSERT INTO addresses(user_id,label,full_name,phone,address_line,area,district,division,is_inside_dhaka,is_default)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [
          req.user.id,
          input.label ?? "Home",
          input.full_name,
          input.phone,
          input.address_line,
          input.area ?? null,
          input.district,
          input.division ?? null,
          shippingFeeForDistrict(input.district) === 80,
          input.is_default ?? false,
        ],
      );
      await client.query("COMMIT");
      return sendSuccess(res, rows[0], "Address created", 201);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }),
);

meRouter.patch(
  "/addresses/:id",
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) => {
    const input = addressSchema.partial().parse(req.body);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (input.is_default)
        await client.query(
          "UPDATE addresses SET is_default=false WHERE user_id=$1",
          [req.user.id],
        );
      const fields = [
        "label",
        "full_name",
        "phone",
        "address_line",
        "area",
        "district",
        "division",
        "is_default",
      ];
      const values = fields.map((field) => input[field] ?? null);
      const { rows } = await client.query(
        `UPDATE addresses SET label=COALESCE($3,label),full_name=COALESCE($4,full_name),phone=COALESCE($5,phone),
       address_line=COALESCE($6,address_line),area=COALESCE($7,area),district=COALESCE($8,district),
       division=COALESCE($9,division),is_default=COALESCE($10,is_default),
       is_inside_dhaka=CASE WHEN $8 IS NULL THEN is_inside_dhaka ELSE $11 END
       WHERE id=$1 AND user_id=$2 RETURNING *`,
        [
          req.params.id,
          req.user.id,
          ...values,
          input.district ? shippingFeeForDistrict(input.district) === 80 : null,
        ],
      );
      if (!rows[0]) throw new ApiError(404, "Address not found");
      await client.query("COMMIT");
      return sendSuccess(res, rows[0], "Address updated");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }),
);

meRouter.delete(
  "/addresses/:id",
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      "DELETE FROM addresses WHERE id=$1 AND user_id=$2",
      [req.params.id, req.user.id],
    );
    if (!result.rowCount) throw new ApiError(404, "Address not found");
    return sendSuccess(res, null, "Address deleted");
  }),
);
