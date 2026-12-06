import { Router } from "express";
import { pool } from "../config/db.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendSuccess } from "../utils/response.js";
import { pagination } from "../utils/pagination.js";
import { ApiError } from "../utils/ApiError.js";
import { validate } from "../middlewares/validate.js";
import {
  catalogQuery,
  paginationQuery,
  slugParam,
} from "../validators/schemas.js";

export const catalogRouter = Router();

catalogRouter.get(
  "/categories",
  asyncHandler(async (_req, res) => {
    const { rows } = await pool.query(
      "SELECT * FROM categories WHERE is_active=true ORDER BY sort_order,name",
    );
    return sendSuccess(res, rows);
  }),
);

catalogRouter.get(
  "/products/suggest",
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || "").slice(0, 80);
    if (!q) return sendSuccess(res, []);
    const { rows } = await pool.query(
      `SELECT p.id,p.title,p.slug,p.images,p.price,p.discount_price,c.slug AS category_slug
       FROM products p JOIN categories c ON c.id=p.category_id JOIN "user" s ON s.id=p.seller_id
       WHERE p.is_active=true AND p.deleted_at IS NULL AND s.role='seller' AND s.seller_status='approved' AND s.is_active=true
       AND (p.title ILIKE $1 OR p.brand ILIKE $1) ORDER BY p.sold_count DESC LIMIT 6`,
      [`%${q}%`],
    );
    return sendSuccess(res, rows);
  }),
);

catalogRouter.get(
  "/products/flash-deals",
  validate({ query: paginationQuery }),
  asyncHandler(async (req, res) => {
    const { page, limit, offset } = pagination(req.query);
    const { rows } = await pool.query(
      `SELECT p.*,c.name AS category_name,c.slug AS category_slug FROM products p JOIN categories c ON c.id=p.category_id JOIN "user" s ON s.id=p.seller_id
       WHERE p.is_active=true AND p.deleted_at IS NULL AND p.discount_price IS NOT NULL AND p.discount_price < p.price AND s.role='seller' AND s.seller_status='approved' AND s.is_active=true
       ORDER BY ((p.price-p.discount_price)/p.price) DESC LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    return sendSuccess(res, rows, "Flash deals", 200, { page, limit });
  }),
);

catalogRouter.get(
  "/products/new-arrivals",
  validate({ query: paginationQuery }),
  asyncHandler(async (req, res) => {
    const { page, limit, offset } = pagination(req.query);
    const { rows } = await pool.query(
      `SELECT p.*,c.name AS category_name,c.slug AS category_slug FROM products p JOIN categories c ON c.id=p.category_id JOIN "user" s ON s.id=p.seller_id
       WHERE p.is_active=true AND p.deleted_at IS NULL AND s.role='seller' AND s.seller_status='approved' AND s.is_active=true
       ORDER BY p.created_at DESC LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    return sendSuccess(res, rows, "New arrivals", 200, { page, limit });
  }),
);

catalogRouter.get(
  "/products/best-sellers",
  validate({ query: paginationQuery }),
  asyncHandler(async (req, res) => {
    const { page, limit, offset } = pagination(req.query);
    const { rows } = await pool.query(
      `SELECT p.*,c.name AS category_name,c.slug AS category_slug FROM products p JOIN categories c ON c.id=p.category_id JOIN "user" s ON s.id=p.seller_id
       WHERE p.is_active=true AND p.deleted_at IS NULL AND s.role='seller' AND s.seller_status='approved' AND s.is_active=true
       ORDER BY p.sold_count DESC LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    return sendSuccess(res, rows, "Best sellers", 200, { page, limit });
  }),
);

catalogRouter.get(
  "/products/by-ids",
  asyncHandler(async (req, res) => {
    const identifiers = [
      ...new Set(
        [req.query.ids, req.query.slugs]
          .flatMap((value) => String(value || "").split(","))
          .map((value) => value.trim())
          .filter(Boolean),
      ),
    ].slice(0, 24);
    if (!identifiers.length) return sendSuccess(res, []);
    const { rows } = await pool.query(
      `SELECT p.*,c.name AS category_name,c.slug AS category_slug FROM products p JOIN categories c ON c.id=p.category_id
       WHERE (p.id::text = ANY($1::text[]) OR p.slug = ANY($1::text[]))
         AND p.is_active=true AND p.deleted_at IS NULL`,
      [identifiers],
    );
    return sendSuccess(res, rows);
  }),
);

catalogRouter.get(
  "/products/filters",
  asyncHandler(async (req, res) => {
    const category = req.query.category ? String(req.query.category) : null;
    const params = [];
    let cond = "p.is_active=true AND p.deleted_at IS NULL";
    if (category) { params.push(category); cond += " AND c.slug=$" + params.length; }
    const brands = await pool.query(
      `SELECT p.brand, count(*)::int AS count FROM products p JOIN categories c ON c.id=p.category_id WHERE ${cond} AND p.brand IS NOT NULL GROUP BY p.brand ORDER BY count DESC`,
      params,
    );
    const price = await pool.query(
      `SELECT COALESCE(min(COALESCE(p.discount_price,p.price)),0)::numeric(12,2) AS min, COALESCE(max(COALESCE(p.discount_price,p.price)),0)::numeric(12,2) AS max FROM products p JOIN categories c ON c.id=p.category_id WHERE ${cond}`,
      params,
    );
    const ratings = await pool.query(
      `SELECT floor(p.avg_rating)::int AS rating, count(*)::int AS count FROM products p JOIN categories c ON c.id=p.category_id WHERE ${cond} GROUP BY 1 ORDER BY 1 DESC`,
      params,
    );
    // spec keys/values from specifications jsonb
    const specs = await pool.query(
      `SELECT key, value, count(*)::int AS count FROM products p JOIN categories c ON c.id=p.category_id,
       LATERAL jsonb_each_text(p.specifications) AS s(key,value) WHERE ${cond} GROUP BY key,value ORDER BY key,count DESC`,
      params,
    );
    const specMap = {};
    for (const r of specs.rows) {
      if (!specMap[r.key]) specMap[r.key] = [];
      specMap[r.key].push({ value: r.value, count: r.count });
    }
    return sendSuccess(res, {
      brands: brands.rows,
      priceRange: price.rows[0],
      ratings: ratings.rows,
      specifications: specMap,
    });
  }),
);

catalogRouter.get(
  "/products/featured",
  validate({ query: paginationQuery }),
  asyncHandler(async (req, res) => {
    const { page, limit, offset } = pagination(req.query);
    const { rows } = await pool.query(
      `SELECT p.* FROM products p JOIN "user" s ON s.id=p.seller_id
     WHERE p.is_active=true AND p.is_featured=true AND p.deleted_at IS NULL
     AND s.role='seller' AND s.seller_status='approved' AND s.is_active=true
     ORDER BY p.created_at DESC LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    return sendSuccess(res, rows, "Featured products", 200, { page, limit });
  }),
);

catalogRouter.get(
  "/products",
  validate({ query: catalogQuery }),
  asyncHandler(async (req, res) => {
    const { page, limit, offset } = pagination(req.query);
    const conditions = [
      "p.is_active=true",
      "p.deleted_at IS NULL",
      "c.is_active=true",
    ];
    const values = [];
    const add = (sql, value) => {
      values.push(value);
      conditions.push(sql.replace("?", `$${values.length}`));
    };
    if (req.query.q) {
      values.push(String(req.query.q).slice(0, 120));
      const parameter = `$${values.length}`;
      conditions.push(
        `(p.search_vector @@ plainto_tsquery('simple',${parameter}) OR p.title % ${parameter} OR p.brand % ${parameter} OR p.title ILIKE '%' || ${parameter} || '%' OR p.brand ILIKE '%' || ${parameter} || '%' OR p.description ILIKE '%' || ${parameter} || '%')`,
      );
    }
    if (req.query.category) add("c.slug=?", String(req.query.category));
    if (req.query.brand) add("p.brand ILIKE ?", String(req.query.brand));
    if (req.query.minPrice !== undefined)
      add("COALESCE(p.discount_price,p.price)>=?::numeric", req.query.minPrice);
    if (req.query.maxPrice !== undefined)
      add("COALESCE(p.discount_price,p.price)<=?::numeric", req.query.maxPrice);
    if (req.query.minRating)
      add("p.avg_rating>=?::numeric", Number(req.query.minRating));
    if (req.query.inStock === "true") conditions.push("p.stock_quantity>0");
    const sortMap = {
      "price-asc": "p.price ASC",
      "price-desc": "p.price DESC",
      newest: "p.created_at DESC",
      "best-selling": "p.sold_count DESC",
      "top-rated": "p.avg_rating DESC,p.rating_count DESC",
    };
    const sort = sortMap[req.query.sort] ?? sortMap.newest;
    const visibility = `JOIN "user" seller ON seller.id=p.seller_id AND seller.role='seller'
    AND seller.seller_status='approved' AND seller.is_active=true`;
    const count = await pool.query(
      `SELECT count(*)::int AS total FROM products p JOIN categories c ON c.id=p.category_id ${visibility} WHERE ${conditions.join(" AND ")}`,
      values,
    );
    values.push(limit, offset);
    const { rows } = await pool.query(
      `SELECT p.*,c.name AS category_name,c.slug AS category_slug FROM products p
     JOIN categories c ON c.id=p.category_id ${visibility} WHERE ${conditions.join(" AND ")}
     ORDER BY ${sort} LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    );
    return sendSuccess(res, rows, "Products loaded", 200, {
      page,
      limit,
      total: count.rows[0].total,
    });
  }),
);

catalogRouter.get(
  "/products/:slug/related",
  validate({ params: slugParam }),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT related.* FROM products base JOIN categories category ON category.id=base.category_id AND category.is_active=true
     JOIN products related ON related.category_id=base.category_id
     JOIN categories related_category ON related_category.id=related.category_id AND related_category.is_active=true
     JOIN "user" seller ON seller.id=related.seller_id AND seller.role='seller' AND seller.seller_status='approved' AND seller.is_active=true
     WHERE (base.slug=$1 OR base.id::text=$1) AND base.is_active=true AND base.deleted_at IS NULL
       AND related.id<>base.id AND related.is_active=true AND related.deleted_at IS NULL
     ORDER BY related.is_featured DESC,related.avg_rating DESC LIMIT 8`,
      [req.params.slug],
    );
    return sendSuccess(res, rows);
  }),
);

catalogRouter.get(
  "/products/:slug/reviews",
  validate({ params: slugParam }),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT r.id,r.rating,r.comment,r.created_at,u.name AS customer_name
     FROM reviews r JOIN products p ON p.id=r.product_id JOIN "user" u ON u.id=r.user_id
     WHERE (p.slug=$1 OR p.id::text=$1) AND COALESCE(r.is_hidden,false)=false ORDER BY r.created_at DESC LIMIT 100`,
      [req.params.slug],
    );
    return sendSuccess(res, rows);
  }),
);

catalogRouter.get(
  "/products/:slug",
  validate({ params: slugParam }),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT p.*,c.name AS category_name,c.slug AS category_slug,sp.shop_name,sp.shop_slug
     FROM products p JOIN categories c ON c.id=p.category_id JOIN seller_profiles sp ON sp.user_id=p.seller_id
     JOIN "user" seller ON seller.id=p.seller_id AND seller.role='seller' AND seller.seller_status='approved' AND seller.is_active=true
     WHERE p.slug=$1 AND p.is_active=true AND c.is_active=true AND p.deleted_at IS NULL`,
      [req.params.slug],
    );
    if (!rows[0]) throw new ApiError(404, "Product not found");
    return sendSuccess(res, rows[0]);
  }),
);
