import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/authMiddleware.js";
import { env } from "../config/env.js";
import { pool } from "../config/db.js";
import { paymentRateLimit } from "../middlewares/rateLimit.js";
import { validate } from "../middlewares/validate.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendSuccess } from "../utils/response.js";
import { ApiError } from "../utils/ApiError.js";
import {
  initializePayment,
  markPaymentFailed,
  verifyAndRecordPayment,
} from "../services/payments.js";

export const paymentsRouter = Router();
const successCallbackSchema = z.object({
  val_id: z.string().min(1).max(200),
  tran_id: z.string().min(1).max(100),
});
const statusCallbackSchema = z.object({
  tran_id: z.string().min(1).max(100),
  value_a: z.string().uuid().optional(),
});
paymentsRouter.post(
  "/init",
  paymentRateLimit,
  requireAuth,
  validate({ body: z.object({ orderId: z.string().uuid(), method: z.enum(["cod","bkash","nagad","visa","mastercard","test_mobile"]).optional() }) }),
  asyncHandler(async (req, res) => {
    const result = await initializePayment({
      orderId: req.body.orderId,
      userId: req.user.id,
      method: req.body.method,
    });
    return sendSuccess(res, result, "Payment session initialized", 201);
  }),
);

paymentsRouter.get(
  "/status/:orderId",
  requireAuth,
  validate({ params: z.object({ orderId: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      "SELECT id,order_id,status,val_id,paid_at,amount,currency,method FROM payments WHERE order_id=$1 ORDER BY created_at DESC LIMIT 1",
      [req.params.orderId],
    );
    const { rows: orderRows } = await pool.query(
      "SELECT id,status,payment_status,payment_method,total FROM orders WHERE id=$1 AND user_id=$2",
      [req.params.orderId, req.user.id],
    );
    if (!orderRows[0]) throw new ApiError(404, "Order not found");
    return sendSuccess(res, { order: orderRows[0], payment: rows[0] || null });
  }),
);

async function redirectResult(res, status, orderId) {
  const pathMap = { success: "/payment/success", failed: "/payment/fail", cancelled: "/payment/cancel" };
  const url = new URL(pathMap[status] || "/payment/result", env.FRONTEND_URL);
  if (orderId) url.searchParams.set("orderId", orderId);
  return res.redirect(303, url.toString());
}

paymentsRouter.post(
  "/success",
  paymentRateLimit,
  validate({ body: successCallbackSchema }),
  asyncHandler(async (req, res) => {
    const result = await verifyAndRecordPayment({
      valId: req.body.val_id,
      tranId: req.body.tran_id,
    });
    return redirectResult(res, "success", result.orderId);
  }),
);
paymentsRouter.post(
  "/ipn",
  paymentRateLimit,
  validate({ body: successCallbackSchema }),
  asyncHandler(async (req, res) => {
    await verifyAndRecordPayment({
      valId: req.body.val_id,
      tranId: req.body.tran_id,
    });
    return res.status(200).send("OK");
  }),
);
paymentsRouter.post(
  "/fail",
  paymentRateLimit,
  requireAuth,
  validate({ body: statusCallbackSchema }),
  asyncHandler(async (req, res) => {
    await markPaymentFailed(req.body.tran_id, "failed");
    return redirectResult(res, "failed", req.body.value_a);
  }),
);
paymentsRouter.post(
  "/cancel",
  paymentRateLimit,
  requireAuth,
  validate({ body: statusCallbackSchema }),
  asyncHandler(async (req, res) => {
    await markPaymentFailed(req.body.tran_id, "cancelled");
    return redirectResult(res, "cancelled", req.body.value_a);
  }),
);

paymentsRouter.post(
  "/test-mobile/confirm",
  paymentRateLimit,
  requireAuth,
  validate({ body: z.object({ orderId: z.string().uuid(), tranId: z.string().min(1) }) }),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows: payRows } = await client.query("SELECT * FROM payments WHERE tran_id=$1 AND order_id=$2 FOR UPDATE", [req.body.tranId, req.body.orderId]);
      if (!payRows[0]) throw new ApiError(404, "Payment not found");
      const payment = payRows[0];
      const { rows: orderRows } = await client.query("SELECT * FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE", [req.body.orderId, req.user.id]);
      if (!orderRows[0]) throw new ApiError(404, "Order not found");
      if (payment.status !== "paid") {
        await client.query("UPDATE payments SET status='paid',val_id=$2,paid_at=now() WHERE id=$1", [payment.id, `TEST-${req.body.tranId}`]);
        await client.query("UPDATE orders SET payment_status='paid' WHERE id=$1", [req.body.orderId]);
      }
      await client.query("COMMIT");
      return sendSuccess(res, { orderId: req.body.orderId }, "Test payment confirmed");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }),
);
