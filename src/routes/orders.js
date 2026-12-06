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
import {
  CUSTOMER_RECEIPT_NOTE,
  canCustomerConfirmReceipt,
} from "../utils/orderRules.js";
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
      `SELECT o.*,
              (SELECT max(h.created_at) FROM order_status_history h
               WHERE h.order_id=o.id AND h.changed_by=o.user_id AND h.note=$3) AS customer_received_at
       FROM orders o WHERE o.id=$1 AND o.user_id=$2`,
      [req.params.id, req.user.id, CUSTOMER_RECEIPT_NOTE],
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
  "/:id/received",
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows: orderRows } = await client.query(
        "SELECT * FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE",
        [req.params.id, req.user.id],
      );
      const order = orderRows[0];
      if (!order) throw new ApiError(404, "Order not found");

      const { rows: receiptRows } = await client.query(
        `SELECT max(created_at) AS received_at FROM order_status_history
         WHERE order_id=$1 AND changed_by=$2 AND note=$3`,
        [order.id, req.user.id, CUSTOMER_RECEIPT_NOTE],
      );
      if (receiptRows[0].received_at) {
        await client.query("COMMIT");
        return sendSuccess(
          res,
          { ...order, customer_received_at: receiptRows[0].received_at },
          "Receipt already confirmed",
        );
      }

      const { rows: itemRows } = await client.query(
        "SELECT item_status FROM order_items WHERE order_id=$1",
        [order.id],
      );
      if (
        !canCustomerConfirmReceipt(
          order.status,
          itemRows.map((item) => item.item_status),
        )
      ) {
        throw new ApiError(
          409,
          "You can confirm receipt after every item in the order has shipped",
        );
      }

      const { rows: historyRows } = await client.query(
        `INSERT INTO order_status_history(order_id,from_status,to_status,changed_by,note)
         VALUES($1,'shipped','shipped',$2,$3) RETURNING created_at`,
        [order.id, req.user.id, CUSTOMER_RECEIPT_NOTE],
      );
      const { rows: sellerRows } = await client.query(
        "SELECT DISTINCT seller_id FROM order_items WHERE order_id=$1",
        [order.id],
      );
      for (const seller of sellerRows) {
        await client.query(
          "INSERT INTO notifications(user_id,type,title,message) VALUES($1,'order_update','Customer confirmed receipt',$2)",
          [seller.seller_id, `The customer confirmed receipt for order ${order.order_number}. You can now complete it.`],
        );
      }
      await client.query("COMMIT");
      return sendSuccess(
        res,
        { ...order, customer_received_at: historyRows[0].created_at },
        "Receipt confirmed",
      );
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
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
