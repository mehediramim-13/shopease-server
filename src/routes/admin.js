import { Router } from "express";
import slugify from "slugify";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/authMiddleware.js";
import { pool } from "../config/db.js";
import { validate } from "../middlewares/validate.js";
import {
  paginationQuery,
  productSchema,
  uuidParam,
} from "../validators/schemas.js";
import { adjustStock } from "../services/stock.js";
import { cancelOrder, transitionOrder } from "../services/orders.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { pagination } from "../utils/pagination.js";
import { sendSuccess } from "../utils/response.js";

export const adminRouter = Router();
adminRouter.use(requireAuth, requireRole("admin"));
const categorySchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(1000).optional(),
  image: z.string().url().optional(),
  parent_id: z.string().uuid().optional().nullable(),
  sort_order: z.coerce.number().int().optional(),
  is_active: z.boolean().optional(),
});

adminRouter.get(
  "/categories",
  asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      "SELECT * FROM categories ORDER BY sort_order,name",
    );
    return sendSuccess(res, rows);
  }),
);
adminRouter.post(
  "/categories",
  validate({ body: categorySchema }),
  asyncHandler(async (req, res) => {
    const { name, description, image, parent_id, sort_order, is_active } =
      req.body;
    const { rows } = await pool.query(
      `INSERT INTO categories(name,slug,description,image,parent_id,sort_order,is_active)
     VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        name,
        slugify(name, { lower: true, strict: true }),
        description ?? null,
        image ?? null,
        parent_id ?? null,
        sort_order ?? 0,
        is_active ?? true,
      ],
    );
    return sendSuccess(res, rows[0], "Category created", 201);
  }),
);
adminRouter.patch(
  "/categories/:id",
  validate({ params: uuidParam, body: categorySchema.partial() }),
  asyncHandler(async (req, res) => {
    const current = await pool.query("SELECT * FROM categories WHERE id=$1", [
      req.params.id,
    ]);
    if (!current.rows[0]) throw new ApiError(404, "Category not found");
    const merged = { ...current.rows[0], ...req.body };
    const { rows } = await pool.query(
      `UPDATE categories SET name=$2,slug=$3,description=$4,image=$5,parent_id=$6,sort_order=$7,is_active=$8
     WHERE id=$1 RETURNING *`,
      [
        req.params.id,
        merged.name,
        slugify(merged.name, { lower: true, strict: true }),
        merged.description,
        merged.image,
        merged.parent_id,
        merged.sort_order,
        merged.is_active,
      ],
    );
    return sendSuccess(res, rows[0], "Category updated");
  }),
);
adminRouter.delete(
  "/categories/:id",
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) => {
    const { rowCount } = await pool.query(
      "UPDATE categories SET is_active=false WHERE id=$1",
      [req.params.id],
    );
    if (!rowCount) throw new ApiError(404, "Category not found");
    return sendSuccess(res, null, "Category deactivated");
  }),
);

adminRouter.get(
  "/products",
  validate({ query: paginationQuery }),
  asyncHandler(async (req, res) => {
    const { page, limit, offset } = pagination(req.query);
    const { rows } = await pool.query(
      `SELECT p.*,sp.shop_name,u.name AS seller_name,u.email AS seller_email
       FROM products p
       LEFT JOIN seller_profiles sp ON sp.user_id=p.seller_id
       LEFT JOIN "user" u ON u.id=p.seller_id
       WHERE p.deleted_at IS NULL
       ORDER BY p.created_at DESC LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    return sendSuccess(res, rows, "Products loaded", 200, { page, limit });
  }),
);
adminRouter.post(
  "/products",
  validate({
    body: productSchema.extend({ seller_id: z.string().min(1) }),
  }),
  asyncHandler(async (req, res) => {
    const { seller_id: sellerId, ...input } = req.body;
    if (input.discount_price != null && input.discount_price >= input.price)
      throw new ApiError(400, "Discount price must be less than regular price");
    const seller = await pool.query(
      "SELECT 1 FROM \"user\" WHERE id=$1 AND role='seller' AND seller_status='approved' AND is_active=true",
      [sellerId],
    );
    if (!seller.rowCount)
      throw new ApiError(400, "An active approved seller is required");
    const slug = `${slugify(input.title, { lower: true, strict: true })}-${input.sku.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `INSERT INTO products(seller_id,category_id,title,slug,short_description,description,brand,price,discount_price,sku,
       stock_quantity,low_stock_threshold,specifications,features,warranty,images,is_active)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
        [
          sellerId,
          input.category_id,
          input.title,
          slug,
          input.short_description ?? null,
          input.description ?? null,
          input.brand ?? null,
          input.price,
          input.discount_price ?? null,
          input.sku,
          input.stock_quantity,
          input.low_stock_threshold ?? 5,
          JSON.stringify(input.specifications ?? {}),
          input.features ?? [],
          input.warranty ?? null,
          JSON.stringify(input.images ?? []),
          input.is_active ?? true,
        ],
      );
      if (input.stock_quantity > 0) {
        await client.query(
          "INSERT INTO stock_logs(product_id,change,reason,created_by) VALUES($1,$2,'restock',$3)",
          [rows[0].id, input.stock_quantity, req.user.id],
        );
      }
      await client.query("COMMIT");
      return sendSuccess(res, rows[0], "Product created", 201);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }),
);
adminRouter.patch(
  "/products/:id",
  validate({
    params: uuidParam,
    body: productSchema.partial().omit({ stock_quantity: true }).strict(),
  }),
  asyncHandler(async (req, res) => {
    const current = await pool.query(
      "SELECT * FROM products WHERE id=$1 AND deleted_at IS NULL",
      [req.params.id],
    );
    if (!current.rows[0]) throw new ApiError(404, "Product not found");
    const merged = { ...current.rows[0], ...req.body };
    if (
      merged.discount_price != null &&
      Number(merged.discount_price) >= Number(merged.price)
    ) {
      throw new ApiError(400, "Discount price must be less than regular price");
    }
    const { rows } = await pool.query(
      `UPDATE products SET category_id=$2,title=$3,short_description=$4,description=$5,brand=$6,price=$7,discount_price=$8,
     sku=$9,stock_quantity=$10,low_stock_threshold=$11,specifications=$12,features=$13,warranty=$14,images=$15,is_active=($16 AND is_approved)
     WHERE id=$1 RETURNING *`,
      [
        req.params.id,
        merged.category_id,
        merged.title,
        merged.short_description,
        merged.description,
        merged.brand,
        merged.price,
        merged.discount_price,
        merged.sku,
        merged.stock_quantity,
        merged.low_stock_threshold,
        JSON.stringify(merged.specifications),
        merged.features,
        merged.warranty,
        JSON.stringify(merged.images),
        merged.is_active,
      ],
    );
    return sendSuccess(res, rows[0], "Product updated");
  }),
);
adminRouter.delete(
  "/products/:id",
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) => {
    const { rowCount } = await pool.query(
      "UPDATE products SET is_active=false,deleted_at=now() WHERE id=$1 AND deleted_at IS NULL",
      [req.params.id],
    );
    if (!rowCount) throw new ApiError(404, "Product not found");
    return sendSuccess(res, null, "Product deactivated");
  }),
);
adminRouter.patch(
  "/products/:id/stock",
  validate({
    params: uuidParam,
    body: z.object({
      change: z.coerce
        .number()
        .int()
        .refine((value) => value !== 0),
      reason: z.enum(["manual_adjust", "restock"]).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const product = await adjustStock({
      productId: req.params.id,
      quantityChange: req.body.change,
      reason:
        req.body.reason ?? (req.body.change > 0 ? "restock" : "manual_adjust"),
      actorId: req.user.id,
    });
    return sendSuccess(res, product, "Stock adjusted");
  }),
);

adminRouter.get(
  "/orders",
  asyncHandler(async (req, res) => {
    const page = Number(req.query.page || 1);
    const limit = Math.min(Number(req.query.limit || 20), 100);
    const offset = (page - 1) * limit;
    const conds = [];
    const vals = [];
    const add = (sql, v) => { vals.push(v); conds.push(sql.replace("?", "$" + vals.length)); };
    if (req.query.status) add("o.status=?", req.query.status);
    if (req.query.paymentStatus) add("o.payment_status=?", req.query.paymentStatus);
    if (req.query.dateFrom) add("o.created_at >= ?::date", req.query.dateFrom);
    if (req.query.dateTo) add("o.created_at < ?::date + interval '1 day'", req.query.dateTo);
    // q filter omitted for simplicity
    // q needs 3 params; handle separately above is wrong. Rebuild q handling:
    const where = conds.length ? "WHERE " + conds.join(" AND ") : "";
    const [orders, total] = await Promise.all([
      pool.query(
        `SELECT o.*,u.name AS customer_name,u.email AS customer_email FROM orders o JOIN "user" u ON u.id=o.user_id ${where} ORDER BY o.created_at DESC LIMIT $${vals.length + 1} OFFSET $${vals.length + 2}`,
        [...vals, limit, offset],
      ),
      pool.query(`SELECT count(*)::int AS total FROM orders o JOIN "user" u ON u.id=o.user_id ${where}`, vals),
    ]);
    return sendSuccess(res, orders.rows, "Orders loaded", 200, { page, limit, total: total.rows[0].total });
  }),
);
adminRouter.get(
  "/orders/:id",
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT o.*,u.name AS customer_name,u.email AS customer_email FROM orders o
     JOIN "user" u ON u.id=o.user_id WHERE o.id=$1`,
      [req.params.id],
    );
    if (!rows[0]) throw new ApiError(404, "Order not found");
    const [items, timeline] = await Promise.all([
      pool.query(
        "SELECT * FROM order_items WHERE order_id=$1 ORDER BY created_at",
        [req.params.id],
      ),
      pool.query(
        "SELECT * FROM order_status_history WHERE order_id=$1 ORDER BY created_at",
        [req.params.id],
      ),
    ]);
    return sendSuccess(res, {
      ...rows[0],
      items: items.rows,
      timeline: timeline.rows,
    });
  }),
);
adminRouter.patch(
  "/orders/:id/status",
  validate({
    params: uuidParam,
    body: z.object({
      status: z.enum(["placed", "confirmed", "packed", "shipped", "delivered"]),
      note: z.string().max(500).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const order = await transitionOrder({
      orderId: req.params.id,
      nextStatus: req.body.status,
      actor: req.user,
      note: req.body.note,
      adminOverride: true,
    });
    return sendSuccess(res, order, "Order status updated");
  }),
);
adminRouter.post(
  "/orders/:id/cancel",
  validate({
    params: uuidParam,
    body: z.object({ reason: z.string().min(3).max(500) }),
  }),
  asyncHandler(async (req, res) => {
    const order = await cancelOrder({
      orderId: req.params.id,
      actor: req.user,
      reason: req.body.reason,
      admin: true,
    });
    return sendSuccess(res, order, "Order cancelled");
  }),
);
adminRouter.patch(
  "/orders/:id/payment",
  validate({
    params: uuidParam,
    body: z.object({ status: z.enum(["paid", "refunded"]) }),
  }),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      "UPDATE orders SET payment_status=$2 WHERE id=$1 AND (payment_method='cod' OR payment_status='paid') RETURNING *",
      [req.params.id, req.body.status],
    );
    if (!rows[0])
      throw new ApiError(
        404,
        "Order not found or payment status cannot be changed",
      );
    await pool.query(
      "UPDATE payments SET status=$2 WHERE order_id=$1 AND status IN ('paid','refunded')",
      [req.params.id, req.body.status],
    );
    return sendSuccess(res, rows[0], "Payment status updated");
  }),
);

adminRouter.get(
  "/customers",
  validate({ query: z.object({ q: z.string().max(100).optional() }) }),
  asyncHandler(async (req, res) => {
    const search =
      typeof req.query.q === "string" ? `%${req.query.q.slice(0, 100)}%` : null;
    const { rows } = await pool.query(
      `SELECT id,name,email,phone,role,seller_status,is_active,"createdAt"
     FROM "user" WHERE role='customer' AND ($1::text IS NULL OR name ILIKE $1 OR email ILIKE $1)
     ORDER BY "createdAt" DESC LIMIT 200`,
      [search],
    );
    return sendSuccess(res, rows);
  }),
);
adminRouter.patch(
  "/customers/:id/active",
  validate({
    params: z.object({ id: z.string().min(1) }),
    body: z.object({ active: z.boolean() }),
  }),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE "user" SET is_active=$2 WHERE id=$1 AND role='customer'
     RETURNING id,name,email,is_active`,
      [req.params.id, req.body.active],
    );
    if (!rows[0]) throw new ApiError(404, "Customer not found");
    return sendSuccess(res, rows[0], "Customer status updated");
  }),
);
adminRouter.get(
  "/sellers",
  validate({ query: z.object({ q: z.string().max(100).optional() }) }),
  asyncHandler(async (req, res) => {
    const search = typeof req.query.q === "string" ? `%${req.query.q}%` : null;
    const { rows } = await pool.query(
      `SELECT u.id,u.name,u.email,u.phone,u.seller_status,u.is_active,s.shop_name,s.shop_slug,s.district,s.created_at
     FROM "user" u LEFT JOIN seller_profiles s ON s.user_id=u.id WHERE u.seller_status<>'none'
     AND ($1::text IS NULL OR u.name ILIKE $1 OR u.email ILIKE $1 OR s.shop_name ILIKE $1)
     ORDER BY s.created_at DESC NULLS LAST`,
      [search],
    );
    return sendSuccess(res, rows);
  }),
);
adminRouter.patch(
  "/sellers/:id/status",
  validate({
    params: z.object({ id: z.string().min(1) }),
    body: z.object({
      status: z.enum(["approved", "rejected"]),
      reason: z.string().max(500).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `UPDATE "user" SET seller_status=$2::seller_status,role=CASE WHEN $3::text='approved' THEN 'seller' ELSE 'customer' END
       WHERE id=$1 AND seller_status IN ('pending','rejected') RETURNING id,name,seller_status,role`,
        [req.params.id, req.body.status, req.body.status],
      );
      if (!rows[0])
        throw new ApiError(404, "Pending seller application not found");
      if (req.body.status === "approved") {
        await client.query(
          "UPDATE seller_profiles SET approved_by=$2,approved_at=now() WHERE user_id=$1",
          [req.params.id, req.user.id],
        );
      }
      await client.query(
        "INSERT INTO notifications(user_id,type,title,message) VALUES($1,'seller_application',$2,$3)",
        [
          req.params.id,
          req.body.status === "approved"
            ? "Seller application approved"
            : "Seller application rejected",
          req.body.reason ?? `Your seller application was ${req.body.status}.`,
        ],
      );
      await client.query("COMMIT");
      return sendSuccess(res, rows[0], `Seller application ${req.body.status}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }),
);
adminRouter.patch(
  "/sellers/:id/active",
  validate({
    params: z.object({ id: z.string().min(1) }),
    body: z.object({ active: z.boolean() }),
  }),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE "user" SET is_active=$2 WHERE id=$1 AND role='seller' RETURNING id,name,email,is_active`,
      [req.params.id, req.body.active],
    );
    if (!rows[0]) throw new ApiError(404, "Seller not found");
    return sendSuccess(res, rows[0], "Seller status updated");
  }),
);
adminRouter.get(
  "/low-stock",
  asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT p.*,sp.shop_name FROM products p LEFT JOIN seller_profiles sp ON sp.user_id=p.seller_id
     WHERE p.is_active=true AND p.deleted_at IS NULL AND p.stock_quantity<=p.low_stock_threshold
     ORDER BY p.stock_quantity,p.title`,
    );
    return sendSuccess(res, rows);
  }),
);
adminRouter.get(
  "/dashboard",
  asyncHandler(async (req, res) => {
    const rangeSchema = z.object({
      from: z.string().date().optional(),
      to: z.string().date().optional(),
    });
    const range = rangeSchema.parse(req.query);
    const from =
      range.from ??
      new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const to = range.to ?? new Date().toISOString().slice(0, 10);
    const [
      daily,
      best,
      categories,
      total,
      statusCounts,
      newCustomers,
      topSellers,
    ] = await Promise.all([
      pool.query(
        `SELECT date_trunc('day',created_at)::date AS day,count(*)::int AS orders,
       COALESCE(sum(total) FILTER(WHERE payment_status='paid'),0)::numeric(12,2) AS sales
       FROM orders WHERE created_at >= $1::date AND created_at < $2::date + interval '1 day' AND status<>'cancelled'
       GROUP BY 1 ORDER BY 1`,
        [from, to],
      ),
      pool.query(
        `SELECT p.id,p.title,sum(oi.quantity)::int AS units_sold FROM order_items oi JOIN products p ON p.id=oi.product_id
       JOIN orders o ON o.id=oi.order_id WHERE o.status<>'cancelled' AND o.created_at >= $1::date AND o.created_at < $2::date + interval '1 day'
       GROUP BY p.id ORDER BY units_sold DESC LIMIT 10`,
        [from, to],
      ),
      pool.query(
        `SELECT c.name AS category,sum(oi.line_total)::numeric(12,2) AS revenue FROM order_items oi JOIN products p ON p.id=oi.product_id
       JOIN categories c ON c.id=p.category_id JOIN orders o ON o.id=oi.order_id
       WHERE o.payment_status='paid' AND o.created_at >= $1::date AND o.created_at < $2::date + interval '1 day'
       GROUP BY c.id ORDER BY revenue DESC`,
        [from, to],
      ),
      pool.query(
        `SELECT count(*)::int AS order_count,COALESCE(sum(total) FILTER(WHERE payment_status='paid'),0)::numeric(12,2) AS revenue
       FROM orders WHERE created_at >= $1::date AND created_at < $2::date + interval '1 day' AND status<>'cancelled'`,
        [from, to],
      ),
      pool.query(
        "SELECT status,count(*)::int AS count FROM orders GROUP BY status",
      ),
      pool.query(
        `SELECT count(*)::int AS count FROM "user" WHERE role='customer' AND "createdAt">=$1::date AND "createdAt"<$2::date+interval '1 day'`,
        [from, to],
      ),
      pool.query(
        `SELECT u.id,sp.shop_name,sum(oi.line_total)::numeric(12,2) AS revenue
       FROM order_items oi JOIN "user" u ON u.id=oi.seller_id LEFT JOIN seller_profiles sp ON sp.user_id=u.id
       JOIN orders o ON o.id=oi.order_id WHERE o.payment_status='paid' AND o.created_at >= $1::date AND o.created_at < $2::date + interval '1 day'
       GROUP BY u.id,sp.shop_name ORDER BY revenue DESC LIMIT 10`,
        [from, to],
      ),
    ]);
    return sendSuccess(res, {
      dateRange: { from, to },
      ordersPerDay: daily.rows,
      bestSellingProducts: best.rows,
      revenueByCategory: categories.rows,
      totals: total.rows[0],
      ordersByStatus: statusCounts.rows,
      newCustomers: newCustomers.rows[0].count,
      topSellers: topSellers.rows,
    });
  }),
);
adminRouter.patch("/products/:id/featured", validate({ params: uuidParam, body: z.object({ featured: z.boolean() }) }), asyncHandler(async (req, res) => {
  const { rows } = await pool.query("UPDATE products SET is_featured=$2 WHERE id=$1 RETURNING *", [req.params.id, req.body.featured]);
  if (!rows[0]) throw new ApiError(404, "Product not found");
  return sendSuccess(res, rows[0], "Product featured updated");
}));
adminRouter.patch("/products/:id/approve", validate({ params: uuidParam }), asyncHandler(async (req, res) => {
  const { rows } = await pool.query("UPDATE products SET is_approved=true,is_active=true WHERE id=$1 AND deleted_at IS NULL RETURNING *", [req.params.id]);
  if (!rows[0]) throw new ApiError(404, "Product not found");
  return sendSuccess(res, rows[0], "Product approved");
}));
adminRouter.get("/orders/export.csv", asyncHandler(async (_req, res) => {
  const { rows } = await pool.query("SELECT order_number,status,payment_status,total,created_at FROM orders ORDER BY created_at DESC");
  const lines = ["order_number,status,payment_status,total,created_at"];
  for (const r of rows) lines.push([r.order_number,r.status,r.payment_status,r.total,r.created_at].join(","));
  res.setHeader("Content-Type","text/csv");
  res.send(lines.join("\n"));
}));
adminRouter.get("/customers/:id", validate({ params: z.object({ id: z.string().min(1) }) }), asyncHandler(async (req, res) => {
  const { rows: u } = await pool.query("SELECT * FROM \"user\" WHERE id=$1 AND role='customer'", [req.params.id]);
  if (!u[0]) throw new ApiError(404, "Customer not found");
  const { rows: orders } = await pool.query("SELECT * FROM orders WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50", [req.params.id]);
  return sendSuccess(res, { profile: u[0], orders });
}));
adminRouter.get("/sellers/:id", validate({ params: z.object({ id: z.string().min(1) }) }), asyncHandler(async (req, res) => {
  const { rows: u } = await pool.query("SELECT * FROM \"user\" WHERE id=$1", [req.params.id]);
  if (!u[0]) throw new ApiError(404, "Seller not found");
  const { rows: shop } = await pool.query("SELECT * FROM seller_profiles WHERE user_id=$1", [req.params.id]);
  const { rows: products } = await pool.query("SELECT * FROM products WHERE seller_id=$1 AND deleted_at IS NULL", [req.params.id]);
  const { rows: sales } = await pool.query("SELECT COALESCE(sum(oi.line_total),0)::numeric(12,2) AS revenue FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE oi.seller_id=$1 AND (o.payment_status='paid' OR o.payment_method='cod')", [req.params.id]);
  return sendSuccess(res, { profile: u[0], shop: shop[0] || null, products, revenue: sales[0].revenue });
}));
