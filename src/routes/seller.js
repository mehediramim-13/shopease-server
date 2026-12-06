import { Router } from "express";
import { randomUUID } from "node:crypto";
import slugify from "slugify";
import { z } from "zod";
import {
  requireApprovedSeller,
  requireAuth,
  requireRole,
} from "../auth/authMiddleware.js";
import { pool } from "../config/db.js";
import { supabase } from "../config/supabase.js";
import { env } from "../config/env.js";
import { imageUpload } from "../middlewares/upload.js";
import { validate } from "../middlewares/validate.js";
import { productSchema, uuidParam } from "../validators/schemas.js";
import { transitionOrder } from "../services/orders.js";
import { CUSTOMER_RECEIPT_NOTE } from "../utils/orderRules.js";
import { adjustStock } from "../services/stock.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendSuccess } from "../utils/response.js";

export const sellerRouter = Router();
sellerRouter.use(requireAuth);
const applicationSchema = z.object({
  shopName: z.string().min(2).max(120),
  description: z.string().max(2000).optional(),
  phone: z.string().min(7).max(24),
  address: z.string().min(5).max(300),
  district: z.string().min(2).max(100),
  logoUrl: z.string().url().max(500).optional(),
  bannerUrl: z.string().url().max(500).optional(),
  tradeLicense: z.string().max(200).optional(),
  nidNumber: z.string().max(50).optional(),
});

sellerRouter.post(
  "/apply",
  requireRole("customer", "seller"),
  validate({ body: applicationSchema }),
  asyncHandler(async (req, res) => {
    if (req.user.sellerStatus === "approved")
      throw new ApiError(409, "Your seller account is already approved");
    const { shopName, description, phone, address, district, logoUrl, bannerUrl, tradeLicense, nidNumber } = req.body;
    const slugBase = slugify(shopName, { lower: true, strict: true });
    const shopSlug = `${slugBase}-${req.user.id.slice(-6).toLowerCase()}`;
    const autoApprove = env.SELLER_AUTO_APPROVE;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO seller_profiles(user_id,shop_name,shop_slug,description,phone,address,district,logo_url,banner_url,trade_license,nid_number)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT(user_id) DO UPDATE SET shop_name=EXCLUDED.shop_name,shop_slug=EXCLUDED.shop_slug,
       description=EXCLUDED.description,phone=EXCLUDED.phone,address=EXCLUDED.address,district=EXCLUDED.district,
       logo_url=EXCLUDED.logo_url,banner_url=EXCLUDED.banner_url,trade_license=EXCLUDED.trade_license,nid_number=EXCLUDED.nid_number`,
        [
          req.user.id,
          shopName,
          shopSlug,
          description ?? null,
          phone,
          address,
          district,
          logoUrl ?? null,
          bannerUrl ?? null,
          tradeLicense ?? null,
          nidNumber ?? null,
        ],
      );
      if (autoApprove) {
        await client.query(
          "UPDATE \"user\" SET seller_status='approved', role='seller' WHERE id=$1",
          [req.user.id],
        );
        await client.query(
          "UPDATE seller_profiles SET approved_by=$2, approved_at=now() WHERE user_id=$1",
          [req.user.id, req.user.id],
        );
      } else {
        await client.query(
          "UPDATE \"user\" SET seller_status='pending' WHERE id=$1",
          [req.user.id],
        );
        await client.query(
          `INSERT INTO notifications(user_id,type,title,message)
         SELECT id,'seller_application','Seller application received',$1 FROM "user" WHERE role='admin' AND is_active=true`,
          [`${shopName} applied to become a seller.`],
        );
      }
      await client.query("COMMIT");
      return sendSuccess(
        res,
        { shop_name: shopName, shop_slug: shopSlug, seller_status: autoApprove ? "approved" : "pending" },
        "Seller application submitted",
        201,
      );
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }),
);

sellerRouter.use(requireApprovedSeller);

sellerRouter.get(
  "/profile",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      "SELECT * FROM seller_profiles WHERE user_id=$1",
      [req.user.id],
    );
    return sendSuccess(res, rows[0]);
  }),
);

const profileUpdateSchema = z.object({
  shopName: z.string().min(2).max(120).optional(),
  description: z.string().max(2000).optional(),
  phone: z.string().min(7).max(24).optional(),
  address: z.string().min(5).max(300).optional(),
  district: z.string().min(2).max(100).optional(),
  logoUrl: z.string().url().max(500).optional(),
  bannerUrl: z.string().url().max(500).optional(),
  tradeLicense: z.string().max(200).optional(),
  nidNumber: z.string().max(50).optional(),
});

sellerRouter.patch(
  "/profile",
  validate({ body: profileUpdateSchema }),
  asyncHandler(async (req, res) => {
    const input = req.body;
    const current = await pool.query(
      "SELECT * FROM seller_profiles WHERE user_id=$1",
      [req.user.id],
    );
    if (!current.rows[0]) throw new ApiError(404, "Seller profile not found");
    const merged = { ...current.rows[0], ...input };
    const shopName = input.shopName ?? current.rows[0].shop_name;
    const slugBase = slugify(shopName, { lower: true, strict: true });
    const shopSlug = `${slugBase}-${req.user.id.slice(-6).toLowerCase()}`;
    const { rows } = await pool.query(
      `UPDATE seller_profiles SET shop_name=$2,shop_slug=$3,description=$4,phone=$5,address=$6,district=$7,
       logo_url=$8,banner_url=$9,trade_license=$10,nid_number=$11,updated_at=now() WHERE user_id=$1 RETURNING *`,
      [
        req.user.id,
        shopName,
        shopSlug,
        input.description ?? current.rows[0].description,
        input.phone ?? current.rows[0].phone,
        input.address ?? current.rows[0].address,
        input.district ?? current.rows[0].district,
        input.logoUrl ?? current.rows[0].logo_url,
        input.bannerUrl ?? current.rows[0].banner_url,
        input.tradeLicense ?? current.rows[0].trade_license,
        input.nidNumber ?? current.rows[0].nid_number,
      ],
    );
    return sendSuccess(res, rows[0], "Profile updated");
  }),
);

sellerRouter.get(
  "/products",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      "SELECT * FROM products WHERE seller_id=$1 AND deleted_at IS NULL ORDER BY created_at DESC",
      [req.user.id],
    );
    return sendSuccess(res, rows);
  }),
);

sellerRouter.post(
  "/products",
  validate({ body: productSchema }),
  asyncHandler(async (req, res) => {
    const input = req.body;
    if (input.discount_price != null && input.discount_price >= input.price)
      throw new ApiError(
        400,
        "Discount price must be less than the regular price",
      );
    const category = await pool.query(
      "SELECT 1 FROM categories WHERE id=$1 AND is_active=true",
      [input.category_id],
    );
    if (!category.rowCount)
      throw new ApiError(400, "An active product category is required");
    const slug = `${slugify(input.title, { lower: true, strict: true })}-${input.sku.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `INSERT INTO products(seller_id,category_id,title,slug,short_description,description,brand,price,discount_price,sku,
       stock_quantity,low_stock_threshold,specifications,features,warranty,images,is_active,is_approved)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,false,false) RETURNING *`,
        [
          req.user.id,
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
          input.low_stock_threshold ?? env.LOW_STOCK_DEFAULT_THRESHOLD,
          JSON.stringify(input.specifications ?? {}),
          input.features ?? [],
          input.warranty ?? null,
          JSON.stringify(input.images ?? []),
        ],
      );
      if (input.stock_quantity > 0) {
        await client.query(
          "INSERT INTO stock_logs(product_id,change,reason,created_by) VALUES($1,$2,'restock',$3)",
          [rows[0].id, input.stock_quantity, req.user.id],
        );
      }
      await client.query(
        `INSERT INTO notifications(user_id,type,title,message)
         SELECT id,'product_review','Product awaiting review',$1
         FROM "user" WHERE role='admin' AND is_active=true`,
        [`${rows[0].title} was submitted for approval.`],
      );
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

sellerRouter.patch(
  "/products/:id",
  validate({
    params: uuidParam,
    body: productSchema.partial().omit({ stock_quantity: true }).strict(),
  }),
  asyncHandler(async (req, res) => {
    const input = req.body;
    const current = await pool.query(
      "SELECT * FROM products WHERE id=$1 AND seller_id=$2 AND deleted_at IS NULL",
      [req.params.id, req.user.id],
    );
    if (!current.rows[0]) throw new ApiError(404, "Product not found");
    const merged = { ...current.rows[0], ...input };
    if (
      merged.discount_price != null &&
      Number(merged.discount_price) >= Number(merged.price)
    ) {
      throw new ApiError(
        400,
        "Discount price must be less than the regular price",
      );
    }
    const { rows } = await pool.query(
      `UPDATE products SET category_id=$3,title=$4,short_description=$5,description=$6,brand=$7,price=$8,
     discount_price=$9,sku=$10,stock_quantity=$11,low_stock_threshold=$12,specifications=$13,features=$14,
     warranty=$15,images=$16,is_active=($17 AND is_approved) WHERE id=$1 AND seller_id=$2 RETURNING *`,
      [
        req.params.id,
        req.user.id,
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

sellerRouter.delete(
  "/products/:id",
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) => {
    const { rowCount } = await pool.query(
      "UPDATE products SET is_active=false,deleted_at=now() WHERE id=$1 AND seller_id=$2 AND deleted_at IS NULL",
      [req.params.id, req.user.id],
    );
    if (!rowCount) throw new ApiError(404, "Product not found");
    return sendSuccess(res, null, "Product deactivated");
  }),
);

sellerRouter.post(
  "/products/:id/images",
  (req, res, next) => { res.set("Deprecation", "true"); res.set("Sunset", "2027-01-01"); next(); },
  validate({ params: uuidParam }),
  imageUpload.array("images", 5),
  asyncHandler(async (req, res) => {
    const product = await pool.query(
      "SELECT id,images FROM products WHERE id=$1 AND seller_id=$2 AND deleted_at IS NULL",
      [req.params.id, req.user.id],
    );
    if (!product.rows[0]) throw new ApiError(404, "Product not found");
    if (!req.files?.length)
      throw new ApiError(400, "At least one image file is required");
    if (product.rows[0].images.length + req.files.length > 5)
      throw new ApiError(400, "A product can have at most five images");
    const uploaded = [];
    for (const file of req.files) {
      const extension = file.mimetype.split("/")[1].replace("jpeg", "jpg");
      const path = `${req.user.id}/${req.params.id}/${randomUUID()}.${extension}`;
      const { error } = await supabase.storage
        .from(env.SUPABASE_STORAGE_BUCKET)
        .upload(path, file.buffer, {
          contentType: file.mimetype,
          upsert: false,
        });
      if (error)
        throw new ApiError(502, `Image upload failed: ${error.message}`);
      uploaded.push(
        supabase.storage.from(env.SUPABASE_STORAGE_BUCKET).getPublicUrl(path)
          .data.publicUrl,
      );
    }
    const images = [...product.rows[0].images, ...uploaded];
    const { rows } = await pool.query(
      "UPDATE products SET images=$2 WHERE id=$1 RETURNING images",
      [req.params.id, JSON.stringify(images)],
    );
    return sendSuccess(res, rows[0], "Product images uploaded", 201);
  }),
);

sellerRouter.patch(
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
      sellerId: req.user.id,
      quantityChange: req.body.change,
      reason:
        req.body.reason ?? (req.body.change > 0 ? "restock" : "manual_adjust"),
      actorId: req.user.id,
    });
    return sendSuccess(res, product, "Stock adjusted");
  }),
);

sellerRouter.get(
  "/orders",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT oi.*,o.order_number,o.status AS order_status,o.payment_method,o.payment_status,o.address_snapshot,o.created_at,
              (SELECT max(h.created_at) FROM order_status_history h
               WHERE h.order_id=o.id AND h.changed_by=o.user_id AND h.note=$2) AS customer_received_at
     FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE oi.seller_id=$1 ORDER BY o.created_at DESC LIMIT 200`,
      [req.user.id, CUSTOMER_RECEIPT_NOTE],
    );
    return sendSuccess(res, rows);
  }),
);

sellerRouter.patch(
  "/orders/:id/status",
  validate({
    params: uuidParam,
    body: z.object({
      status: z.enum(["confirmed", "packed", "shipped", "delivered"]),
      note: z.string().max(500).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const order = await transitionOrder({
      orderId: req.params.id,
      nextStatus: req.body.status,
      actor: req.user,
      note: req.body.note,
      sellerId: req.user.id,
    });
    return sendSuccess(res, order, "Order items updated");
  }),
);

sellerRouter.get(
  "/orders/:id",
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) => {
    const { rows: items } = await pool.query(
      "SELECT * FROM order_items WHERE order_id=$1 AND seller_id=$2",
      [req.params.id, req.user.id],
    );
    if (!items.length) throw new ApiError(404, "Order not found");
    const { rows: orderRows } = await pool.query(
      "SELECT * FROM orders WHERE id=$1",
      [req.params.id],
    );
    return sendSuccess(res, { order: orderRows[0], items });
  }),
);

sellerRouter.get(
  "/inventory/low-stock",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      "SELECT * FROM products WHERE seller_id=$1 AND is_active=true AND deleted_at IS NULL AND stock_quantity<=low_stock_threshold ORDER BY stock_quantity",
      [req.user.id],
    );
    return sendSuccess(res, rows);
  }),
);

sellerRouter.get(
  "/reviews",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT r.*,p.title AS product_title FROM reviews r JOIN products p ON p.id=r.product_id
       WHERE p.seller_id=$1 ORDER BY r.created_at DESC LIMIT 200`,
      [req.user.id],
    );
    return sendSuccess(res, rows);
  }),
);

sellerRouter.get(
  "/earnings",
  asyncHandler(async (req, res) => {
    const { rows: byDay } = await pool.query(
      `SELECT date_trunc('day',o.created_at)::date AS day,
              COALESCE(sum(oi.line_total),0)::numeric(12,2) AS gross
       FROM order_items oi JOIN orders o ON o.id=oi.order_id
       WHERE oi.seller_id=$1 AND (o.payment_status='paid' OR o.payment_method='cod')
       GROUP BY 1 ORDER BY 1`,
      [req.user.id],
    );
    const { rows: totals } = await pool.query(
      `SELECT COALESCE(sum(oi.line_total),0)::numeric(12,2) AS gross FROM order_items oi JOIN orders o ON o.id=oi.order_id
       WHERE oi.seller_id=$1 AND (o.payment_status='paid' OR o.payment_method='cod')`,
      [req.user.id],
    );
    const gross = Number(totals[0]?.gross || 0);
    const fee = 0; // no platform fee configured
    return sendSuccess(res, { gross, platformFee: fee, net: gross - fee, byDay });
  }),
);

sellerRouter.get(
  "/dashboard",
  asyncHandler(async (req, res) => {
    const [summary, perDay, best, byCategory] = await Promise.all([
      pool.query(
        `SELECT count(DISTINCT oi.order_id)::int AS orders,
       COALESCE(sum(oi.line_total) FILTER (WHERE o.payment_status='paid' OR o.payment_method='cod' AND o.status='delivered'),0)::numeric(12,2) AS revenue,
       count(DISTINCT oi.order_id) FILTER (WHERE oi.item_status IN ('placed','confirmed','packed'))::int AS pending_orders
       FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE oi.seller_id=$1`,
        [req.user.id],
      ),
      pool.query(
        `SELECT date_trunc('day',o.created_at)::date AS day,count(DISTINCT o.id)::int AS orders
       FROM orders o JOIN order_items oi ON oi.order_id=o.id WHERE oi.seller_id=$1 AND o.created_at>now()-interval '30 days'
       GROUP BY 1 ORDER BY 1`,
        [req.user.id],
      ),
      pool.query(
        `SELECT p.id,p.title,sum(oi.quantity)::int AS units_sold FROM order_items oi
       JOIN products p ON p.id=oi.product_id WHERE oi.seller_id=$1 GROUP BY p.id ORDER BY units_sold DESC LIMIT 5`,
        [req.user.id],
      ),
      pool.query(
        `SELECT c.name AS category,COALESCE(sum(oi.line_total),0)::numeric(12,2) AS revenue
       FROM order_items oi JOIN products p ON p.id=oi.product_id JOIN categories c ON c.id=p.category_id
       JOIN orders o ON o.id=oi.order_id WHERE oi.seller_id=$1 AND (o.payment_status='paid' OR o.payment_method='cod' AND o.status='delivered')
       GROUP BY c.id ORDER BY revenue DESC`,
        [req.user.id],
      ),
    ]);
    return sendSuccess(res, {
      summary: summary.rows[0],
      ordersPerDay: perDay.rows,
      bestSellingProducts: best.rows,
      revenueByCategory: byCategory.rows,
    });
  }),
);
