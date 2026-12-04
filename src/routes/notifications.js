import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/authMiddleware.js";
import { pool } from "../config/db.js";
import { validate } from "../middlewares/validate.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendSuccess } from "../utils/response.js";

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);
const idSchema = z.object({ id: z.string().uuid() });

notificationsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      "SELECT * FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100",
      [req.user.id],
    );
    const { rows: unread } = await pool.query(
      "SELECT count(*)::int AS c FROM notifications WHERE user_id=$1 AND is_read=false",
      [req.user.id],
    );
    return sendSuccess(res, rows, "Notifications loaded", 200, { unreadCount: unread[0].c });
  }),
);
notificationsRouter.patch(
  "/:id/read",
  validate({ params: idSchema }),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      "UPDATE notifications SET is_read=true WHERE id=$1 AND user_id=$2 RETURNING *",
      [req.params.id, req.user.id],
    );
    if (!rows[0]) return sendSuccess(res, null, "Notification not found");
    return sendSuccess(res, rows[0], "Notification marked as read");
  }),
);
notificationsRouter.post(
  "/read-all",
  asyncHandler(async (req, res) => {
    const { rowCount } = await pool.query(
      "UPDATE notifications SET is_read=true WHERE user_id=$1 AND is_read=false",
      [req.user.id],
    );
    return sendSuccess(
      res,
      { updated: rowCount },
      "Notifications marked as read",
    );
  }),
);
