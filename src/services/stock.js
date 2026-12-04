import { pool } from "../config/db.js";
import { ApiError } from "../utils/ApiError.js";

export async function adjustStock({
  productId,
  sellerId,
  quantityChange,
  reason,
  actorId,
}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `UPDATE products SET stock_quantity=stock_quantity+$1
       WHERE id=$2 AND ($3::text IS NULL OR seller_id=$3) AND stock_quantity+$1 >= 0
       RETURNING id,stock_quantity,low_stock_threshold,seller_id,title`,
      [quantityChange, productId, sellerId ?? null],
    );
    if (!rows[0])
      throw new ApiError(404, "Product not found or stock cannot be negative");
    await client.query(
      "INSERT INTO stock_logs(product_id,change,reason,created_by) VALUES($1,$2,$3,$4)",
      [
        productId,
        quantityChange,
        reason ?? (quantityChange < 0 ? "manual_adjust" : "restock"),
        actorId,
      ],
    );
    if (rows[0].stock_quantity <= rows[0].low_stock_threshold) {
      const admins = await client.query(
        "SELECT id FROM \"user\" WHERE role='admin' AND is_active=true",
      );
      for (const id of new Set([
        rows[0].seller_id,
        ...admins.rows.map((row) => row.id),
      ])) {
        await client.query(
          "INSERT INTO notifications(user_id,type,title,message) VALUES($1,'low_stock','Low stock alert',$2)",
          [
            id,
            `${rows[0].title} has ${rows[0].stock_quantity} item(s) remaining.`,
          ],
        );
      }
    }
    await client.query("COMMIT");
    return rows[0];
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
