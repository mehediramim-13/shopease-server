import { randomUUID } from "node:crypto";
import { pool } from "../config/db.js";
import { env } from "../config/env.js";
import { sslcommerzBaseUrl } from "../config/sslcommerz.js";
import { ONLINE_PAYMENT_METHODS } from "../config/constants.js";
import { ApiError } from "../utils/ApiError.js";
import { paymentMatches } from "../utils/orderRules.js";

export async function initializePayment({ orderId, userId, method }) {
  const { rows } = await pool.query(
    `SELECT o.*,u.name,u.email,u.phone,items.product_names,items.item_count
     FROM orders o JOIN "user" u ON u.id=o.user_id
     LEFT JOIN LATERAL (
       SELECT string_agg(title_snapshot, ', ' ORDER BY title_snapshot) AS product_names,
              COALESCE(sum(quantity),0)::int AS item_count
       FROM order_items WHERE order_id=o.id
     ) items ON true
     WHERE o.id=$1 AND o.user_id=$2`,
    [orderId, userId],
  );
  const order = rows[0];
  if (!order) throw new ApiError(404, "Order not found");
  if (method && method !== order.payment_method) {
    await pool.query("UPDATE orders SET payment_method=$2 WHERE id=$1 AND payment_status='pending'", [order.id, method]);
    order.payment_method = method;
  }
  if (order.status !== "placed" || order.payment_status !== "pending")
    throw new ApiError(409, "This order is not payable");
  if (order.payment_method === "cod") {
    return { GatewayPageURL: null, tranId: null, orderId: order.id, cod: true };
  }
  if (order.payment_method === "test_mobile") {
    const tranId = `TM${Date.now()}${randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const { rows: paymentRows } = await pool.query(
      "INSERT INTO payments(order_id,method,tran_id,amount,currency,status) VALUES($1,$2,$3,$4,$5,'pending') RETURNING id",
      [order.id, order.payment_method, tranId, order.total, env.CURRENCY],
    );
    return { GatewayPageURL: `${env.FRONTEND_URL}/payment/test-mobile?orderId=${order.id}&tranId=${tranId}`, tranId, orderId: order.id, testMobile: true };
  }
  if (!ONLINE_PAYMENT_METHODS.includes(order.payment_method))
    throw new ApiError(400, "This order does not use online payment");
  const address = order.address_snapshot;
  const tranId = `SE${Date.now()}${randomUUID().replaceAll("-", "").slice(0, 10)}`;
  const { rows: paymentRows } = await pool.query(
    "INSERT INTO payments(order_id,method,tran_id,amount,currency,status) VALUES($1,$2,$3,$4,$5,'pending') RETURNING id",
    [order.id, order.payment_method, tranId, order.total, env.CURRENCY],
  );
  const fields = {
    store_id: env.SSLCOMMERZ_STORE_ID,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWORD,
    total_amount: Number(order.total).toFixed(2),
    currency: env.CURRENCY,
    tran_id: tranId,
    success_url: env.SSLCOMMERZ_SUCCESS_URL,
    fail_url: env.SSLCOMMERZ_FAIL_URL,
    cancel_url: env.SSLCOMMERZ_CANCEL_URL,
    ipn_url: env.SSLCOMMERZ_IPN_URL,
    value_a: order.id,
    cus_name: order.name,
    cus_email: order.email,
    cus_add1: address.address_line,
    cus_city: address.district,
    cus_postcode: "0000",
    cus_country: "Bangladesh",
    cus_phone: address.phone || order.phone || "01700000000",
    ship_name: address.full_name,
    ship_add1: address.address_line,
    ship_city: address.district,
    ship_postcode: "0000",
    ship_country: "Bangladesh",
    product_name: String(
      order.product_names ?? `ShopEase order ${order.order_number}`,
    ).slice(0, 250),
    product_category: "E-commerce",
    product_profile: "general",
    shipping_method: "YES",
    num_of_item: order.item_count || 1,
  };
  if (order.payment_method === "bkash") fields.multi_card_name = "bkash";
  if (order.payment_method === "nagad") fields.multi_card_name = "nagad";
  if (order.payment_method === "visa") fields.multi_card_name = "visacard";
  if (order.payment_method === "mastercard") fields.multi_card_name = "mastercard";
  if (order.payment_method === "card")
    fields.multi_card_name = "visacard,mastercard";

  try {
    const response = await fetch(`${sslcommerzBaseUrl}/gwprocess/v4/api.php`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await response.json();
    await pool.query("UPDATE payments SET gateway_response=$2 WHERE id=$1", [
      paymentRows[0].id,
      JSON.stringify(data),
    ]);
    if (!response.ok || data.status !== "SUCCESS" || !data.GatewayPageURL) {
      await pool.query("UPDATE payments SET status='failed' WHERE id=$1", [
        paymentRows[0].id,
      ]);
      throw new ApiError(
        502,
        "SSLCommerz could not initialize the payment session",
      );
    }
    return { GatewayPageURL: data.GatewayPageURL, tranId, orderId: order.id };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    await pool.query(
      "UPDATE payments SET status='failed',gateway_response=$2 WHERE id=$1",
      [paymentRows[0].id, JSON.stringify({ error: error.message })],
    );
    throw new ApiError(502, "Payment gateway is temporarily unavailable");
  }
}

async function validateTransaction(valId) {
  const url = new URL(
    `${sslcommerzBaseUrl}/validator/api/validationserverAPI.php`,
  );
  url.searchParams.set("val_id", valId);
  url.searchParams.set("store_id", env.SSLCOMMERZ_STORE_ID);
  url.searchParams.set("store_passwd", env.SSLCOMMERZ_STORE_PASSWORD);
  url.searchParams.set("format", "json");
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok)
    throw new ApiError(502, "SSLCommerz validation service failed");
  return response.json();
}

export async function verifyAndRecordPayment({ valId, tranId }) {
  if (!valId || !tranId)
    throw new ApiError(400, "Payment validation identifiers are required");
  const validation = await validateTransaction(valId);
  if (
    !["VALID", "VALIDATED"].includes(String(validation.status).toUpperCase())
  ) {
    throw new ApiError(400, "SSLCommerz did not validate this transaction");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const lookup = await client.query(
      "SELECT id,order_id FROM payments WHERE tran_id=$1",
      [tranId],
    );
    if (!lookup.rows[0])
      throw new ApiError(404, "Payment transaction not found");
    const orderResult = await client.query(
      "SELECT * FROM orders WHERE id=$1 FOR UPDATE",
      [lookup.rows[0].order_id],
    );
    const order = orderResult.rows[0];
    if (!order) throw new ApiError(404, "Payment order not found");
    const paymentResult = await client.query(
      "SELECT * FROM payments WHERE id=$1 FOR UPDATE",
      [lookup.rows[0].id],
    );
    const payment = paymentResult.rows[0];
    if (!payment) throw new ApiError(404, "Payment transaction not found");
    if (payment.status === "paid" && payment.val_id === valId) {
      await client.query("COMMIT");
      return { payment, orderId: payment.order_id, alreadyPaid: true };
    }
    if (order.status === "cancelled" || order.payment_status !== "pending") {
      throw new ApiError(409, "This order is no longer payable");
    }
    if (!paymentMatches(validation, payment, order)) {
      throw new ApiError(
        400,
        "Payment amount, currency, or transaction ID does not match",
      );
    }
    await client.query(
      "UPDATE payments SET status='paid',val_id=$2,gateway_response=$3,paid_at=now() WHERE id=$1",
      [payment.id, valId, JSON.stringify(validation)],
    );
    await client.query("UPDATE orders SET payment_status='paid' WHERE id=$1", [
      order.id,
    ]);
    await client.query(
      "INSERT INTO notifications(user_id,type,title,message) VALUES($1,'payment','Payment received',$2)",
      [order.user_id, `Payment for order ${order.order_number} was verified.`],
    );
    await client.query("COMMIT");
    return {
      payment: { ...payment, status: "paid", val_id: valId },
      orderId: order.id,
      alreadyPaid: false,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function markPaymentFailed(tranId, status) {
  if (!tranId) return;
  await pool.query(
    `UPDATE payments SET status=$2,gateway_response=gateway_response || $3::jsonb
     WHERE tran_id=$1 AND status='pending'`,
    [tranId, status, JSON.stringify({ callback: status })],
  );
}

export async function expireUnpaidOrders() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const candidates = await client.query(
      `SELECT * FROM orders WHERE payment_method IN ('bkash','nagad','card') AND payment_status='pending'
       AND status='placed' AND created_at < now() - ($1::text || ' minutes')::interval
       ORDER BY created_at LIMIT 50 FOR UPDATE SKIP LOCKED`,
      [env.PAYMENT_TIMEOUT_MINUTES],
    );
    for (const order of candidates.rows) {
      const payments = await client.query(
        "SELECT id FROM payments WHERE order_id=$1 AND status='paid' FOR UPDATE",
        [order.id],
      );
      if (payments.rowCount) continue;
      const items = await client.query(
        "SELECT product_id,quantity FROM order_items WHERE order_id=$1 FOR UPDATE",
        [order.id],
      );
      for (const item of items.rows) {
        if (!item.product_id) continue;
        await client.query(
          "UPDATE products SET stock_quantity=stock_quantity+$1,sold_count=GREATEST(0,sold_count-$1) WHERE id=$2",
          [item.quantity, item.product_id],
        );
        await client.query(
          "INSERT INTO stock_logs(product_id,change,reason,reference_id) VALUES($1,$2,'order_cancelled',$3)",
          [item.product_id, item.quantity, order.id],
        );
      }
      await client.query(
        "UPDATE orders SET status='cancelled',cancelled_reason='Payment timeout' WHERE id=$1",
        [order.id],
      );
      await client.query(
        "UPDATE order_items SET item_status='cancelled' WHERE order_id=$1",
        [order.id],
      );
      await client.query(
        "UPDATE payments SET status='cancelled' WHERE order_id=$1 AND status='pending'",
        [order.id],
      );
      await client.query(
        "INSERT INTO order_status_history(order_id,from_status,to_status,note) VALUES($1,'placed','cancelled','Payment timeout')",
        [order.id],
      );
      await client.query(
        "INSERT INTO notifications(user_id,type,title,message) VALUES($1,'order_update','Order expired',$2)",
        [
          order.user_id,
          `Order ${order.order_number} was cancelled because payment was not completed in time.`,
        ],
      );
    }
    await client.query("COMMIT");
    return candidates.rowCount;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
