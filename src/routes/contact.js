import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/authMiddleware.js";
import { pool } from "../config/db.js";
import { validate } from "../middlewares/validate.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendSuccess } from "../utils/response.js";
import { uploadRateLimit } from "../middlewares/rateLimit.js";

const router = Router();

router.post("/", uploadRateLimit, validate({ body: z.object({
  name: z.string().min(1).max(120),
  email: z.string().email(),
  subject: z.string().max(200).optional(),
  message: z.string().min(1).max(5000),
}) }), asyncHandler(async (req, res) => {
  const { name, email, subject, message } = req.body;
  const { rows } = await pool.query(
    "INSERT INTO contact_messages(name,email,subject,message) VALUES($1,$2,$3,$4) RETURNING *",
    [name, email, subject ?? null, message],
  );
  return sendSuccess(res, rows[0], "Message received", 201);
}));

// admin list
const adminRouter = Router();
adminRouter.use(requireAuth, requireRole("admin"));
adminRouter.get("/", asyncHandler(async (_req, res) => {
  const { rows } = await pool.query("SELECT * FROM contact_messages ORDER BY created_at DESC LIMIT 200");
  return sendSuccess(res, rows);
}));

const newsletterRouter = Router();
newsletterRouter.post("/subscribe", uploadRateLimit, validate({ body: z.object({ email: z.string().email() }) }), asyncHandler(async (req, res) => {
  await pool.query("INSERT INTO newsletter_subscribers(email) VALUES($1) ON CONFLICT(email) DO NOTHING", [req.body.email]);
  return sendSuccess(res, null, "Subscribed");
}));

export { router as contactRouter, adminRouter as contactAdminRouter, newsletterRouter };
