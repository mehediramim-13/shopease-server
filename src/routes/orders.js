import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/authMiddleware.js";
import { pool } from "../config/db.js";
import { validate } from "../middlewares/validate.js";
import {
  orderCreateSchema,
  paginationQuery,
  uuidParam,
} from "../validators/schemas.js";
import { cancelOrder, createOrder } from "../services/orders.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { pagination } from "../utils/pagination.js";
import { sendSuccess } from "../utils/response.js";

export const ordersRouter = Router();
ordersRouter.use(requireAuth);

ordersRouter.get(
  "/",
  validate({ query: paginationQuery }),
  asyncHandler(async (req, res) => {
    const { page, limit, offset } = pagination(req.query);
    const [orders, total] = await Promise.all([
      pool.query(
        "SELECT * FROM orders WHERE user_id=$1 ORDER BY created_at DESC LIMIT $2 OFFSET $3",
        [req.user.id, limit, offset],
      ),
      pool.query("SELECT count(*)::int AS total FROM orders WHERE user_id=$1", [
        req.user.id,
      ]),
    ]);
    return sendSuccess(res, orders.rows, "Orders loaded", 200, {
      page,
      limit,
      total: total.rows[0].total,
    });
  }),
);

ordersRouter.post(
  "/",
  validate({ body: orderCreateSchema }),
  asyncHandler(async (req, res) => {
    const order = await createOrder({ userId: req.user.id, ...req.body });
    return sendSuccess(res, order, "Order placed", 201);
  }),
);

ordersRouter.get(
  "/:id/tracking",
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) => {
    const order = await pool.query(
      "SELECT id,order_number,status,created_at FROM orders WHERE id=$1 AND user_id=$2",
      [req.params.id, req.user.id],
    );
    if (!order.rows[0]) throw new ApiError(404, "Order not found");
    const { rows } = await pool.query(
      "SELECT from_status,to_status,note,created_at FROM order_status_history WHERE order_id=$1 ORDER BY created_at",
      [req.params.id],
    );
    return sendSuccess(res, { order: order.rows[0], timeline: rows });
  }),
);

ordersRouter.get(
  "/:id",
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      "SELECT * FROM orders WHERE id=$1 AND user_id=$2",
      [req.params.id, req.user.id],
    );
    if (!rows[0]) throw new ApiError(404, "Order not found");
    const items = await pool.query(
      "SELECT * FROM order_items WHERE order_id=$1 ORDER BY created_at",
      [req.params.id],
    );
    const timeline = await pool.query(
      "SELECT * FROM order_status_history WHERE order_id=$1 ORDER BY created_at",
      [req.params.id],
    );
    return sendSuccess(res, {
      ...rows[0],
      items: items.rows,
      timeline: timeline.rows,
    });
  }),
);

ordersRouter.post(
  "/:id/cancel",
  validate({
    params: uuidParam,
    body: z.object({ reason: z.string().max(500).optional() }),
  }),
  asyncHandler(async (req, res) => {
    const order = await cancelOrder({
      orderId: req.params.id,
      actor: req.user,
      reason: req.body.reason,
    });
    return sendSuccess(res, order, "Order cancelled");
  }),
);
