# ShopEase Backend

ShopEase is a Node.js 20+ / Express REST API for a multi-vendor Bangladesh e-commerce demo. It uses Supabase PostgreSQL with parameterized SQL, Better Auth, Supabase Storage, and **SSLCommerz sandbox only**. It does not process real payments.

## Requirements

- Node.js 20 or newer and npm
- A Supabase project with PostgreSQL and a public `product-images` storage bucket
- Google OAuth credentials for the requested Google sign-in flow
- SSLCommerz sandbox merchant credentials
- A public HTTPS callback URL when testing payment notifications

## Setup

1. Copy `.env.example` to `.env` in this folder, or keep a single `.env` in the workspace root — the server loads both locations.
2. Fill in the credentials described below. Keep `.env` private and never commit it.
3. Run:

   ```sh
   npm install
   npm run setup
   npm run dev
   ```

   `npm run setup` applies the numbered SQL migrations using `DIRECT_URL`, then loads the SQL seed files in `database/seeds/sql` (12 categories, four approved sellers, one customer, 240 products and sample reviews) and bootstraps the admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD`. Every catalog and demo record is stored in Supabase; no product, category or user data is hardcoded in application code. To run the operations separately use `npm run db:migrate` and `npm run db:seed`. `npm start` starts the production process. `npm run db:reset` drops the public schema and is permitted only when `NODE_ENV` is not `production`; it then reapplies migrations and seeds.

   Demo product and category images are real Creative Commons URLs collected through the [Openverse](https://openverse.org/) API and served from public CDNs (Flickr, Pexels, Unsplash and StockSnap). The URLs are stored directly in the SQL seed files, so no placeholder images are used.

The server checks database connectivity before listening and reports the port, environment, auth configuration and sandbox payment mode. Swagger UI is at `http://localhost:5000/api/docs`; its OpenAPI document is at `/api/docs/openapi.json`. The importable Postman collection is `postman_collection.json`.

## Finding each environment value

### Server

- `NODE_ENV`: use `development` locally, `test` in tests, and `production` when deployed.
- `PORT`: the port your host exposes; local default is `5000`.
- `BACKEND_URL`: externally reachable base URL for this API, such as `http://localhost:5000` locally.
- `FRONTEND_URL`: the exact web app origin (for example `http://localhost:3000` locally or `https://shop.example.com` in production).
- `CORS_ORIGINS`: comma-separated additional allowed frontend origins, with no trailing slash. The `FRONTEND_URL` origin is always allowed; credentials are enabled.

### Supabase and PostgreSQL

1. Create a project at [supabase.com](https://supabase.com) and choose a strong database password.
2. In **Project Settings → Database → Connection string**, copy the **Session pooler** connection string for `DATABASE_URL` (user `postgres.[project-ref]`, port 5432). TLS is enabled automatically for Supabase hosts.
3. Use the same session pooler string for `DIRECT_URL`; migrations and development resets use this connection. If your direct host resolves only to IPv6, the pooler is required because most local networks cannot reach it.
4. In **Project Settings → API**, copy the Project URL to `SUPABASE_URL` and the `service_role` secret key to `SUPABASE_SERVICE_ROLE_KEY`. Never expose this key in a browser.
5. In **Storage**, create a bucket named `product-images`. Product uploads use the service-role key and the bucket's public URL; keep the service key private.
6. `SUPABASE_STORAGE_BUCKET` should match that bucket name (`product-images` by default).

### Better Auth and Google OAuth

- `BETTER_AUTH_SECRET`: use a unique secret of at least 32 characters. Generate one with:
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
- `BETTER_AUTH_URL`: the public base URL of the backend; locally use `http://localhost:5000`.
- `GOOGLE_CALLBACK_URL`: optional explicit callback URI; defaults to `{BETTER_AUTH_URL}/api/auth/callback/google` and startup rejects any configured value that does not match exactly.
- `BETTER_AUTH_COOKIE_SAME_SITE`: defaults to `lax` for same-site frontend/backend deployments. Set to `none` only for cross-site production deployments using HTTPS. Cookies are `Secure` only in production, remain host-only (no `Domain` attribute), and are `HttpOnly`.
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`: set both values together. In [Google Cloud Console](https://console.cloud.google.com/), create/select a project, configure the OAuth consent screen, and create an **OAuth client ID → Web application**. Set the authorized redirect URI to exactly `GOOGLE_CALLBACK_URL` (local: `http://localhost:5000/api/auth/callback/google`; production: `<BETTER_AUTH_URL>/api/auth/callback/google`). Startup logs this URI and validates any explicit value against Better Auth's route. This server-side OAuth flow does not need an authorized JavaScript origin; if one is configured, use `FRONTEND_URL`. Set the frontend `NEXT_PUBLIC_APP_URL` to the same origin as `FRONTEND_URL`.
- Public signup always creates a customer. Seller access is requested through the seller application API and only becomes active after admin approval.

### SSLCommerz sandbox

1. Register for an SSLCommerz sandbox merchant account through SSLCommerz's developer/sandbox portal and obtain its sandbox Store ID and Store Password.
2. Set `SSLCOMMERZ_STORE_ID` and `SSLCOMMERZ_STORE_PASSWORD`. The application rejects `SSLCOMMERZ_IS_LIVE=true`; payment initiation and validation always use the sandbox endpoint.
3. Keep `SSLCOMMERZ_IS_LIVE=false`. Set success, fail, cancel, and IPN URLs to your backend's `/api/payments/...` endpoints. For local IPN tests, expose port 5000 with `ngrok http 5000`, then set `SSLCOMMERZ_IPN_URL` to `https://<your-ngrok-host>/api/payments/ipn`. Update `BACKEND_URL` and callback values if your frontend or provider needs the tunneled backend URL.
4. `PAYMENT_TIMEOUT_MINUTES` controls when an unpaid online order is cancelled and its inventory restored. COD does not contact the payment gateway.
5. bKash, Nagad and card payments are routed through SSLCommerz sandbox. No real money is charged.

### Business and admin bootstrap

- `SHIPPING_FEE_INSIDE_DHAKA` and `SHIPPING_FEE_OUTSIDE_DHAKA` are BDT amounts (defaults: 80 and 120).
- `LOW_STOCK_DEFAULT_THRESHOLD` sets the default product alert threshold; `CURRENCY` is `BDT`.
- `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `ADMIN_NAME` are used by `npm run db:seed` to bootstrap the first admin. Use a unique password with at least 12 characters. The seed promotes this account to admin; it does not permit users to select admin during signup.

## Demo accounts

After seeding, demo seller and customer accounts use `ShopEaseDemo2026!`:

- Admin: credentials from `ADMIN_EMAIL` / `ADMIN_PASSWORD`
- Customer: `customer@example.com`
- Approved sellers: `technova@example.com`, `gadgetgrove@example.com`, `bytebeyond@example.com`, `nextgen@example.com`

Change demo passwords before exposing any seeded environment.

## API overview

All application endpoints use `/api` and JSON responses shaped as `{ "success": true, "message": "...", "data": {}, "meta": {} }` (the `meta` property is included for paginated data). Better Auth handles `/api/auth/*` and stores its sessions in the same PostgreSQL database.

- Public catalog: `/api/health`, `/api/categories`, `/api/products` (search, filters, sorting, pagination), `/api/products/featured`, `/api/products/:slug`, product reviews and related products
- Customer: `/me`, `/me/addresses`, `/shipping/calculate`, `/checkout/summary`, `/cart`, `/wishlist`, `/orders`, `/reviews`, `/notifications`
- Payments: `/payments/init`, `/payments/retry/:orderId`, `/payments/success`, `/payments/fail`, `/payments/cancel`, `/payments/ipn`
- Approved seller: `/seller/profile`, `/seller/apply`, `/seller/products`, `/seller/orders`, `/seller/dashboard`
- Admin: `/admin/categories`, `/admin/products`, `/admin/orders`, `/admin/customers`, `/admin/sellers`, `/admin/low-stock`, `/admin/dashboard`

Seller product and order operations are scoped to that seller's records. Customers can access only their own addresses, cart, wishlist, and orders. Stock deduction locks inventory in the order transaction; insufficient stock aborts the complete checkout. Only a delivered order item can be reviewed. Order status changes are recorded and sent to the customer as notifications. Shipping cost and payment totals are calculated server-side.

## Development checks

```sh
npm test
npm run lint
```

Tests for HTTP docs/404 behavior and deterministic inventory, shipping, order lifecycle and payment-validation rules do not need a Supabase connection.
