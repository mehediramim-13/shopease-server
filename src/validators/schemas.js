import { z } from "zod";

export const uuidParam = z.object({ id: z.string().uuid() });
export const slugParam = z.object({ slug: z.string().min(1).max(180) });
export const paginationQuery = z.object({
  page: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
});
export const catalogQuery = paginationQuery
  .extend({
    q: z.string().max(120).optional(),
    category: z.string().max(180).optional(),
    brand: z.string().max(100).optional(),
    minPrice: z.coerce.number().nonnegative().optional(),
    maxPrice: z.coerce.number().nonnegative().optional(),
    minRating: z.coerce.number().min(0).max(5).optional(),
    inStock: z.enum(["true", "false"]).optional(),
    sort: z
      .enum(["price-asc", "price-desc", "newest", "best-selling", "top-rated"])
      .optional(),
  })
  .refine(
    (value) =>
      value.minPrice === undefined ||
      value.maxPrice === undefined ||
      value.minPrice <= value.maxPrice,
    {
      message: "minPrice must not exceed maxPrice",
      path: ["minPrice"],
    },
  );
export const addressSchema = z.object({
  label: z.string().max(40).optional(),
  full_name: z.string().min(2).max(120),
  phone: z.string().min(7).max(24),
  address_line: z.string().min(5).max(300),
  area: z.string().max(120).optional(),
  district: z.string().min(2).max(100),
  division: z.string().max(100).optional(),
  is_default: z.boolean().optional(),
});
export const productSchema = z.object({
  category_id: z.string().uuid(),
  title: z.string().min(3).max(220),
  short_description: z.string().max(500).optional(),
  description: z.string().max(10000).optional(),
  brand: z.string().max(100).optional(),
  price: z.coerce.number().positive(),
  discount_price: z.coerce.number().positive().optional().nullable(),
  sku: z.string().min(2).max(100),
  stock_quantity: z.coerce.number().int().nonnegative(),
  low_stock_threshold: z.coerce.number().int().nonnegative().optional(),
  specifications: z.record(z.unknown()).optional(),
  features: z.array(z.string().max(250)).max(30).optional(),
  warranty: z.string().max(120).optional(),
  images: z.array(z.string().url()).max(5).optional(),
  is_active: z.boolean().optional(),
});
export const orderCreateSchema = z.object({
  addressId: z.string().uuid(),
  paymentMethod: z.enum(["cod", "bkash", "nagad", "card"]),
  notes: z.string().max(1000).optional(),
});
export const statusSchema = z.object({
  status: z.enum(["confirmed", "packed", "shipped", "delivered"]),
  note: z.string().max(500).optional(),
});
export const reviewSchema = z.object({
  product_id: z.string().uuid(),
  order_id: z.string().uuid(),
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().max(2000).optional(),
});
