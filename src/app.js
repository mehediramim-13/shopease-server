import express from "express";
import helmet from "helmet";
import cors from "cors";
import compression from "compression";
import cookieParser from "cookie-parser";
import morgan from "morgan";
import swaggerUi from "swagger-ui-express";
import { toNodeHandler } from "better-auth/node";
import { auth } from "./auth/betterAuth.js";
import { env } from "./config/env.js";
import { authRateLimit } from "./middlewares/rateLimit.js";
import { notFound } from "./middlewares/notFound.js";
import { errorHandler } from "./middlewares/errorHandler.js";
import { apiRouter } from "./routes/index.js";
import { paymentMode } from "./config/sslcommerz.js";

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", env.NODE_ENV === "production" ? 1 : false);
app.locals.auth = auth;
const authHandler = toNodeHandler(auth);

const corsOrigins = [
  ...new Set([
    new URL(env.FRONTEND_URL).origin,
    ...env.CORS_ORIGINS.split(",").map((origin) => origin.trim()),
  ]),
];

app.use(helmet());
app.use(
  cors({
    origin: corsOrigins,
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);
app.use(compression());
app.use(cookieParser());
app.use(morgan(env.NODE_ENV === "production" ? "combined" : "dev"));

// Better Auth requires the raw request stream and must run before body parsers.
app.all("/api/auth/callback/google", async (req, res, next) => {
  try {
    await authHandler(req, res);
  } catch (error) {
    console.error("[auth] Google OAuth callback failed:", error);
    if (res.headersSent) {
      next(error);
      return;
    }
    res.redirect(
      new URL("/login?error=google_failed", env.FRONTEND_URL).toString(),
    );
  }
});
app.all("/api/auth/sign-in/*", authRateLimit, authHandler);
app.all("/api/auth/sign-up/*", authRateLimit, authHandler);
app.all("/api/auth/*", authHandler);
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));

const openApi = {
  openapi: "3.0.3",
  info: {
    title: "ShopEase API",
    version: "1.0.0",
    description:
      "Multi-vendor Bangladesh e-commerce API. Payments use SSLCommerz sandbox unless explicitly configured otherwise.",
  },
  servers: [{ url: `${env.BACKEND_URL}/api` }],
  components: {
    securitySchemes: {
      cookieAuth: {
        type: "apiKey",
        in: "cookie",
        name: "better-auth.session_token",
      },
    },
  },
  paths: {
    "/health": {
      get: {
        summary: "Health check",
        responses: { 200: { description: "Healthy" } },
      },
    },
    "/categories": {
      get: {
        summary: "List categories",
        responses: { 200: { description: "Categories" } },
      },
    },
    "/products": {
      get: {
        summary: "Search and filter products",
        responses: { 200: { description: "Paginated products" } },
      },
    },
    "/products/{slug}": {
      get: {
        summary: "Product details",
        parameters: [
          {
            name: "slug",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: { 200: { description: "Product" } },
      },
    },
    "/products/{id}/related": {
      get: {
        summary: "Related products",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: { 200: { description: "Related products" } },
      },
    },
    "/products/{id}/reviews": {
      get: {
        summary: "Product reviews",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string" },
          },
        ],
        responses: { 200: { description: "Reviews" } },
      },
    },
    "/me": {
      get: {
        summary: "Current profile",
        security: [{ cookieAuth: [] }],
        responses: { 200: { description: "Profile" } },
      },
      patch: {
        summary: "Update current profile",
        security: [{ cookieAuth: [] }],
        responses: { 200: { description: "Updated profile" } },
      },
    },
    "/me/addresses": {
      get: {
        summary: "List addresses",
        security: [{ cookieAuth: [] }],
        responses: { 200: { description: "Addresses" } },
      },
      post: {
        summary: "Add an address",
        security: [{ cookieAuth: [] }],
        responses: { 201: { description: "Address" } },
      },
    },
    "/cart": {
      get: {
        summary: "Get cart",
        security: [{ cookieAuth: [] }],
        responses: { 200: { description: "Cart" } },
      },
      post: {
        summary: "Add to cart",
        security: [{ cookieAuth: [] }],
        responses: { 201: { description: "Cart updated" } },
      },
    },
    "/orders": {
      get: {
        summary: "List own orders",
        security: [{ cookieAuth: [] }],
        responses: { 200: { description: "Orders" } },
      },
      post: {
        summary: "Create order from cart",
        security: [{ cookieAuth: [] }],
        responses: { 201: { description: "Order" } },
      },
    },
    "/orders/{id}": {
      get: {
        summary: "Get own order",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        security: [{ cookieAuth: [] }],
        responses: { 200: { description: "Order" } },
      },
    },
    "/orders/{id}/tracking": {
      get: {
        summary: "Order status timeline",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        security: [{ cookieAuth: [] }],
        responses: { 200: { description: "Tracking timeline" } },
      },
    },
    "/orders/{id}/cancel": {
      post: {
        summary: "Cancel an eligible order",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        security: [{ cookieAuth: [] }],
        responses: { 200: { description: "Cancelled order" } },
      },
    },
    "/wishlist": {
      get: {
        summary: "Get wishlist",
        security: [{ cookieAuth: [] }],
        responses: { 200: { description: "Wishlist" } },
      },
      post: {
        summary: "Add to wishlist",
        security: [{ cookieAuth: [] }],
        responses: { 201: { description: "Wishlist item" } },
      },
    },
    "/shipping/calculate": {
      get: {
        summary: "Calculate server-side delivery fee",
        security: [{ cookieAuth: [] }],
        responses: { 200: { description: "Shipping fee" } },
      },
    },
    "/checkout/summary": {
      get: {
        summary: "Calculate checkout totals",
        security: [{ cookieAuth: [] }],
        responses: { 200: { description: "Checkout summary" } },
      },
    },
    "/payments/init": {
      post: {
        summary: "Initialize SSLCommerz sandbox payment",
        security: [{ cookieAuth: [] }],
        responses: { 201: { description: "Gateway URL" } },
      },
    },
    "/payments/retry/{orderId}": {
      post: {
        summary: "Retry an unpaid order payment",
        parameters: [
          {
            name: "orderId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        security: [{ cookieAuth: [] }],
        responses: { 201: { description: "Gateway URL" } },
      },
    },
    "/notifications": {
      get: {
        summary: "List notifications",
        security: [{ cookieAuth: [] }],
        responses: { 200: { description: "Notifications" } },
      },
    },
    "/reviews": {
      post: {
        summary: "Review a delivered order item",
        security: [{ cookieAuth: [] }],
        responses: { 201: { description: "Review" } },
      },
    },
    "/seller/dashboard": {
      get: {
        summary: "Seller dashboard",
        security: [{ cookieAuth: [] }],
        responses: { 200: { description: "Seller analytics" } },
      },
    },
    "/admin/dashboard": {
      get: {
        summary: "Admin sales dashboard",
        security: [{ cookieAuth: [] }],
        responses: { 200: { description: "Sales analytics" } },
      },
    },
  },
};

app.get("/api/docs/openapi.json", (_req, res) => res.json(openApi));
app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openApi));
app.use("/api", apiRouter);
app.use(notFound);
app.use(errorHandler);

app.locals.paymentMode = paymentMode;
export default app;
