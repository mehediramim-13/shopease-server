import { pool } from "../config/db.js";
import { ONLINE_PAYMENT_METHODS } from "../config/constants.js";
import { shippingFeeForDistrict } from "./shipping.js";
import {
  CUSTOMER_RECEIPT_NOTE,
  canSellerCompleteOrder,
  canTransitionOrder,
  stockAfterReservation,
} from "../utils/orderRules.js";
import { ApiError } from "../utils/ApiError.js";
import { getAppliedCoupon, validateCoupon, computeDiscount } from "./coupons.js";
import { orderNumber as generateOrderNumber } from "../utils/orderId.js";

export async function createOrder({ userId, addressId, paymentMethod, notes }) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const addressResult = await client.query(
      "SELECT * FROM addresses WHERE id = $1 AND user_id = $2 FOR SHARE",
      [addressId, userId],
    );
    if (!addressResult.rowCount)
      throw new ApiError(404, "Delivery address not found");
    const cartResult = await client.query(
      `SELECT c.product_id, c.quantity, p.seller_id, p.title, p.price, p.discount_price, p.stock_quantity,
              p.low_stock_threshold, p.title AS product_title
       FROM cart_items c JOIN products p ON p.id = c.product_id
       WHERE c.user_id = $1 AND p.is_active = true AND p.deleted_at IS NULL
       ORDER BY p.id FOR UPDATE OF p`,
      [userId],
    );
    if (!cartResult.rowCount) throw new ApiError(400, "Your cart is empty");
    const items = cartResult.rows;
    for (const item of items) {
      if (stockAfterReservation(item.stock_quantity, item.quantity) === null) {
        throw new ApiError(
          409,
          `Insufficient stock for ${item.title}; available: ${item.stock_quantity}`,
        );
      }
    }

    const totalCents = (value) => Math.round(Number(value) * 100);
    const subtotalCents = items.reduce((sum, item) => {
      const unit =
        item.discount_price == null ? item.price : item.discount_price;
      return sum + totalCents(unit) * item.quantity;
    }, 0);
    const district = addressResult.rows[0].district;
    const shippingFee = shippingFeeForDistrict(district);
    const appliedCoupon = await getAppliedCoupon(userId);
    let discount = 0;
    let couponId = null;
    if (appliedCoupon) {
      const validCoupon = await validateCoupon(appliedCoupon.code, userId, subtotalCents / 100);
      discount = computeDiscount(validCoupon, subtotalCents / 100);
      couponId = validCoupon.id;
    }
    const now = new Date();
    const today = now.toISOString().slice(0, 10).replaceAll("-", "");
    const sequence = await client.query(
      `INSERT INTO daily_order_sequences(order_date, last_value) VALUES($1, 1)
       ON CONFLICT(order_date) DO UPDATE SET last_value = daily_order_sequences.last_value + 1
       RETURNING last_value`,
      [today],
    );
    const orderNumber = generateOrderNumber(now, sequence.rows[0].last_value);
    const total = (
      (subtotalCents + Math.round(shippingFee * 100) - Math.round(discount * 100)) /
      100
    ).toFixed(2);
    const orderResult = await client.query(
      `INSERT INTO orders(order_number,user_id,address_snapshot,subtotal,shipping_fee,discount,total,payment_method,payment_status,notes)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9) RETURNING *`,
      [
        orderNumber,
        userId,
        JSON.stringify(addressResult.rows[0]),
        (subtotalCents / 100).toFixed(2),
        shippingFee,
        discount.toFixed(2),
        total,
        paymentMethod,
        notes ?? null,
      ],
    );
    const order = orderResult.rows[0];
    for (const item of items) {
      const unitPrice =
        item.discount_price == null ? item.price : item.discount_price;
      const lineTotal = ((totalCents(unitPrice) * item.quantity) / 100).toFixed(
        2,
      );
      await client.query(
        `INSERT INTO order_items(order_id,product_id,seller_id,title_snapshot,price_snapshot,quantity,line_total)
         VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [
          order.id,
          item.product_id,
          item.seller_id,
          item.title,
          unitPrice,
          item.quantity,
          lineTotal,
        ],
      );
      await client.query(
        "UPDATE products SET stock_quantity=stock_quantity-$1, sold_count=sold_count+$1 WHERE id=$2",
        [item.quantity, item.product_id],
      );
      await client.query(
        "INSERT INTO stock_logs(product_id,change,reason,reference_id,created_by) VALUES($1,$2,'order_placed',$3,$4)",
        [item.product_id, -item.quantity, order.id, userId],
      );
      const remaining = item.stock_quantity - item.quantity;
      if (remaining <= item.low_stock_threshold) {
        const admins = await client.query(
          "SELECT id FROM \"user\" WHERE role='admin' AND is_active=true",
        );
        const recipients = new Set([
          item.seller_id,
          ...admins.rows.map((row) => row.id),
        ]);
        for (const recipientId of recipients) {
          await client.query(
            "INSERT INTO notifications(user_id,type,title,message) VALUES($1,'low_stock','Low stock alert',$2)",
            [recipientId, `${item.title} has ${remaining} item(s) remaining.`],
          );
        }
      }
    }
    await client.query(
      "INSERT INTO order_status_history(order_id,to_status,changed_by,note) VALUES($1,'placed',$2,'Order placed')",
      [order.id, userId],
    );
    await client.query("DELETE FROM cart_items WHERE user_id=$1", [userId]);
    await client.query("DELETE FROM user_cart_coupons WHERE user_id=$1", [userId]);
    // notify sellers of new order
    const sellerIds = [...new Set(items.map((i) => i.seller_id))];
    for (const sid of sellerIds) {
      await client.query(
        "INSERT INTO notifications(user_id,type,title,message) VALUES($1,'order_update','New order received',$2)",
        [sid, `Order ${order.order_number} has been placed.`],
      );
    }
    if (couponId) {
      await client.query("INSERT INTO coupon_redemptions(coupon_id,user_id,order_id) VALUES($1,$2,$3)", [couponId, userId, order.id]);
    }
    if (!ONLINE_PAYMENT_METHODS.includes(paymentMethod)) {
      await client.query(
        "UPDATE orders SET payment_status='pending' WHERE id=$1",
        [order.id],
      );
    }
    await client.query("COMMIT");
    return { ...order, items };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function cancelOrder({ orderId, actor, reason, admin = false }) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      "SELECT * FROM orders WHERE id=$1 FOR UPDATE",
      [orderId],
    );
    const order = result.rows[0];
    if (!order) throw new ApiError(404, "Order not found");
    if (!admin && order.user_id !== actor.id)
      throw new ApiError(403, "You cannot cancel this order");
    const allowed = admin
      ? ["placed", "confirmed", "packed"]
      : ["placed", "confirmed"];
    if (!allowed.includes(order.status))
      throw new ApiError(409, "This order can no longer be cancelled");
    const items = await client.query(
      "SELECT * FROM order_items WHERE order_id=$1 FOR UPDATE",
      [order.id],
    );
    for (const item of items.rows) {
      if (!item.product_id) continue;
      await client.query(
        "UPDATE products SET stock_quantity=stock_quantity+$1, sold_count=GREATEST(0,sold_count-$1) WHERE id=$2",
        [item.quantity, item.product_id],
      );
      await client.query(
        "INSERT INTO stock_logs(product_id,change,reason,reference_id,created_by) VALUES($1,$2,'order_cancelled',$3,$4)",
        [item.product_id, item.quantity, order.id, actor.id],
      );
    }
    await client.query(
      "UPDATE orders SET status='cancelled',cancelled_reason=$2,cancelled_by=$3 WHERE id=$1",
      [
        order.id,
        reason ??
          (admin ? "Cancelled by administrator" : "Cancelled by customer"),
        actor.id,
      ],
    );
    await client.query(
      "UPDATE order_items SET item_status='cancelled' WHERE order_id=$1",
      [order.id],
    );
    await client.query(
      "INSERT INTO order_status_history(order_id,from_status,to_status,changed_by,note) VALUES($1,$2,'cancelled',$3,$4)",
      [order.id, order.status, actor.id, reason ?? null],
    );
    await client.query(
      "INSERT INTO notifications(user_id,type,title,message) VALUES($1,'order_update','Order cancelled',$2)",
      [order.user_id, `Order ${order.order_number} has been cancelled.`],
    );
    await client.query("COMMIT");
    return { ...order, status: "cancelled" };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function transitionOrder({
  orderId,
  nextStatus,
  actor,
  note,
  sellerId,
  adminOverride = false,
}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      "SELECT * FROM orders WHERE id=$1 FOR UPDATE",
      [orderId],
    );
    const order = result.rows[0];
    if (!order) throw new ApiError(404, "Order not found");
    if (sellerId && nextStatus === "delivered") {
      const receipt = await client.query(
        `SELECT 1 FROM order_status_history
         WHERE order_id=$1 AND changed_by=$2 AND note=$3 LIMIT 1`,
        [orderId, order.user_id, CUSTOMER_RECEIPT_NOTE],
      );
      if (!canSellerCompleteOrder(order.status, receipt.rowCount > 0)) {
        throw new ApiError(
          409,
          "The customer must confirm receipt before you can complete this order",
        );
      }
    }
    if (
      sellerId &&
      ONLINE_PAYMENT_METHODS.includes(order.payment_method) &&
      order.payment_status !== "paid"
    ) {
      throw new ApiError(
        409,
        "Wait for the customer's online payment before processing this order",
      );
    }
    let derivedStatus = nextStatus;
    if (sellerId) {
      const itemResult = await client.query(
        "SELECT id,item_status FROM order_items WHERE order_id=$1 AND seller_id=$2 FOR UPDATE",
        [orderId, sellerId],
      );
      if (!itemResult.rowCount)
        throw new ApiError(404, "No items from your shop are in this order");
      for (const item of itemResult.rows) {
        if (!canTransitionOrder(item.item_status, nextStatus))
          throw new ApiError(
            409,
            `Cannot transition item from ${item.item_status} to ${nextStatus}`,
          );
        await client.query(
          "UPDATE order_items SET item_status=$1 WHERE id=$2",
          [nextStatus, item.id],
        );
      }
      const allItems = await client.query(
        "SELECT item_status FROM order_items WHERE order_id=$1",
        [orderId],
      );
      const rank = ["placed", "confirmed", "packed", "shipped", "delivered"];
      derivedStatus = allItems.rows.every(
        (item) => item.item_status === "delivered",
      )
        ? "delivered"
        : rank[
            Math.min(
              ...allItems.rows.map((item) =>
                Math.max(0, rank.indexOf(item.item_status)),
              ),
            )
          ];
    } else {
      if (!adminOverride && !canTransitionOrder(order.status, nextStatus)) {
        throw new ApiError(
          409,
          `Cannot transition order from ${order.status} to ${nextStatus}`,
        );
      }
      await client.query(
        "UPDATE order_items SET item_status=$1 WHERE order_id=$2",
        [nextStatus, orderId],
      );
    }
    if (derivedStatus !== order.status) {
      await client.query("UPDATE orders SET status=$1 WHERE id=$2", [
        derivedStatus,
        orderId,
      ]);
      if (derivedStatus === "delivered" && order.payment_method === "cod") {
        await client.query(
          "UPDATE orders SET payment_status='paid' WHERE id=$1",
          [orderId],
        );
      }
      await client.query(
        "INSERT INTO order_status_history(order_id,from_status,to_status,changed_by,note) VALUES($1,$2,$3,$4,$5)",
        [orderId, order.status, derivedStatus, actor.id, note ?? null],
      );
      await client.query(
        "INSERT INTO notifications(user_id,type,title,message) VALUES($1,'order_update','Order status updated',$2)",
        [order.user_id, `Order ${order.order_number} is now ${derivedStatus}.`],
      );
    }
    await client.query("COMMIT");
    return { ...order, status: derivedStatus };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
