import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../auth/authMiddleware.js";
import { pool } from "../config/db.js";
import { env } from "../config/env.js";
import { validate } from "../middlewares/validate.js";
import { shippingFeeForDistrict } from "../services/shipping.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendSuccess } from "../utils/response.js";
import { ApiError } from "../utils/ApiError.js";
import { getAppliedCoupon, computeDiscount } from "../services/coupons.js";
import { catalogRouter } from "./catalog.js";
import { meRouter } from "./me.js";
import { cartRouter } from "./cart.js";
import { wishlistRouter } from "./wishlist.js";
import { ordersRouter } from "./orders.js";
import { paymentsRouter } from "./payments.js";
import { reviewsRouter } from "./reviews.js";
import { notificationsRouter } from "./notifications.js";
import { sellerRouter } from "./seller.js";
import { adminRouter } from "./admin.js";
import { adminReviewsRouter } from "./adminReviews.js";
import { uploadsRouter } from "./uploads.js";
import { contactRouter, contactAdminRouter, newsletterRouter } from "./contact.js";
import { shopsRouter } from "./shops.js";
import { couponsRouter } from "./coupons.js";
import { health } from "../controllers/health.js";

export const apiRouter = Router();
apiRouter.get("/health", asyncHandler(health));
apiRouter.get("/config", asyncHandler(async (_req, res) => {
  return sendSuccess(res, {
    features: {
      passwordReset: (process.env.SMTP_HOST || process.env.RESEND_API_KEY) ? true : false,
      emailVerification: (process.env.SMTP_HOST || process.env.RESEND_API_KEY) ? true : false,
      imgbbUpload: Boolean(process.env.IMAGEBB_API_KEY),
      sellerAutoApprove: env.SELLER_AUTO_APPROVE,
      productApprovalRequired: env.PRODUCT_APPROVAL_REQUIRED,
    },
    shipping: { insideDhaka: env.SHIPPING_FEE_INSIDE_DHAKA, outsideDhaka: env.SHIPPING_FEE_OUTSIDE_DHAKA, freeDeliveryThreshold: null },
    currency: env.CURRENCY,
  });
}));
apiRouter.use(catalogRouter);
apiRouter.use("/me", meRouter);
apiRouter.use("/cart", cartRouter);
apiRouter.use("/wishlist", wishlistRouter);
apiRouter.use("/orders", ordersRouter);
apiRouter.use("/payments", paymentsRouter);
apiRouter.use("/reviews", reviewsRouter);
apiRouter.use("/notifications", notificationsRouter);
apiRouter.use("/seller", sellerRouter);
apiRouter.use("/admin", adminRouter);
apiRouter.use("/admin/coupons", couponsRouter);
apiRouter.use("/admin/reviews", adminReviewsRouter);
apiRouter.use("/admin/contact", contactAdminRouter);
apiRouter.use("/contact", contactRouter);
apiRouter.use("/newsletter", newsletterRouter);
apiRouter.use("/uploads", uploadsRouter);
apiRouter.use("/shops", shopsRouter);

apiRouter.get(
  "/shipping/calculate",
  requireAuth,
  validate({ query: z.object({ addressId: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      "SELECT district FROM addresses WHERE id=$1 AND user_id=$2",
      [req.query.addressId, req.user.id],
    );
    if (!rows[0]) throw new ApiError(404, "Address not found");
    return sendSuccess(
      res,
      {
        district: rows[0].district,
        fee: shippingFeeForDistrict(rows[0].district),
      },
      "Shipping calculated",
    );
  }),
);

apiRouter.get(
  "/checkout/summary",
  requireAuth,
  validate({ query: z.object({ addressId: z.string().uuid() }) }),
  asyncHandler(async (req, res) => {
    const [address, cart] = await Promise.all([
      pool.query("SELECT * FROM addresses WHERE id=$1 AND user_id=$2", [
        req.query.addressId,
        req.user.id,
      ]),
      pool.query(
        `SELECT c.quantity,p.price,p.discount_price,p.stock_quantity,p.title,p.id
       FROM cart_items c JOIN products p ON p.id=c.product_id
       WHERE c.user_id=$1 AND p.is_active=true AND p.deleted_at IS NULL`,
        [req.user.id],
      ),
    ]);
    if (!address.rows[0]) throw new ApiError(404, "Address not found");
    if (!cart.rowCount) throw new ApiError(400, "Your cart is empty");
    const items = cart.rows.map((item) => ({
      productId: item.id,
      title: item.title,
      quantity: item.quantity,
      available: item.stock_quantity >= item.quantity,
    }));
    const subtotalCents = cart.rows.reduce(
      (sum, item) =>
        sum +
        Math.round(Number(item.discount_price ?? item.price) * 100) *
          item.quantity,
      0,
    );
    const subtotal = subtotalCents / 100;
    const coupon = await getAppliedCoupon(req.user.id);
    const discount = computeDiscount(coupon, subtotal);
    const shippingFee = shippingFeeForDistrict(address.rows[0].district);
    const total = subtotal - discount + shippingFee;
    return sendSuccess(
      res,
      {
        items,
        subtotal: subtotal.toFixed(2),
        discount: discount.toFixed(2),
        coupon: coupon ? coupon.code : null,
        shippingFee: shippingFee.toFixed(2),
        total: total.toFixed(2),
        address: address.rows[0],
      },
      "Checkout summary",
    );
  }),
);
