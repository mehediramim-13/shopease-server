# API Map — ShopEase Backend

Source of truth: actual route files under `src/routes/`, controllers, `src/app.js`, and Better Auth config (`src/auth/betterAuth.js`). Swagger (`/api/docs`) is **incomplete** and omits many endpoints listed below.

Base URL: `${BACKEND_URL}/api` (Better Auth under `/api/auth/*`).

## Legend
- Role: `public`, `customer`, `seller (approved)`, `admin`.
- "Swagger" = present in the hand-written OpenAPI in `src/app.js`.

---

## Authentication (Better Auth) — `/api/auth/*`

Better Auth mounted via `toNodeHandler(auth)` at `app.all("/api/auth/*")`. Routes are provided by Better Auth, not in Swagger.

| Method | Path | Role | Notes |
|---|---|---|---|
| POST | /api/auth/sign-up/email | public | Email+password signup. Role defaults to `customer`, seller_status `none`, is_active `true` (additional fields are `input: false`, set by DB default). |
| POST | /api/auth/sign-in/email | public | Email+password login. |
| POST | /api/auth/sign-in/social (google) | public | Only if GOOGLE_CLIENT_ID/SECRET configured. |
| POST | /api/auth/sign-out | authenticated | |
| GET  | /api/auth/get-session | authenticated | Returns session + user (incl. role, seller_status). |
| POST/GET | /api/auth/* (other BA endpoints) | varies | password reset, email verification, etc. (BA defaults; not customized). |

Role & shop name handling:
- `role` and `seller_status` are `input: false` additional fields → cannot be set by client at signup; defaults `customer`/`none`.
- Shop name is **not** collected at signup. It is saved later via `POST /api/seller/apply` into `seller_profiles` (shop_name, shop_slug, description, phone, address, district). Admin approves via `PATCH /api/admin/sellers/:id/status`, which sets `user.role='seller'` and `seller_status='approved'`.

---

## Health
| Method | Path | Role | Swagger |
|---|---|---|---|
| GET | /api/health | public | yes |

## Categories
| Method | Path | Role | Swagger |
|---|---|---|---|
| GET | /api/categories | public | yes |
| GET | /api/admin/categories | admin | no (admin group missing from Swagger) |
| POST | /api/admin/categories | admin | no |
| PATCH | /api/admin/categories/:id | admin | no |
| DELETE | /api/admin/categories/:id | admin (soft-deactivate) | no |

## Products
| Method | Path | Role | Swagger |
|---|---|---|---|
| GET | /api/products | public | yes |
| GET | /api/products/featured | public | no |
| GET | /api/products/:slug | public | yes (as /products/{slug}) |
| GET | /api/products/:slug/related | public | yes (as /products/{id}/related) |
| GET | /api/products/:slug/reviews | public | yes (as /products/{id}/reviews) |
| GET | /api/admin/products | admin | no |
| POST | /api/admin/products | admin (requires seller_id) | no |
| PATCH | /api/admin/products/:id | admin | no |
| DELETE | /api/admin/products/:id | admin (soft-delete) | no |
| PATCH | /api/admin/products/:id/stock | admin | no |
| GET | /api/seller/products | seller | no |
| POST | /api/seller/products | seller | no |
| PATCH | /api/seller/products/:id | seller | no |
| DELETE | /api/seller/products/:id | seller (soft-delete) | no |
| PATCH | /api/seller/products/:id/stock | seller | no |
| POST | /api/seller/products/:id/images | seller (ImgBB? Supabase Storage) | no |

Image upload note: seller image upload uses Supabase Storage (`src/middlewares/upload.js` + `imageUpload`), NOT ImgBB. Bucket = `SUPABASE_STORAGE_BUCKET` (default `products`). Max 5 images/product. **No ImgBB integration exists.**

## Cart
| Method | Path | Role | Swagger |
|---|---|---|---|
| GET | /api/cart | customer | yes |
| POST | /api/cart | customer | yes |
| PATCH | /api/cart/:id | customer | no |
| DELETE | /api/cart/:id | customer | no |
| DELETE | /api/cart | customer (clear) | no |

## Wishlist
| Method | Path | Role | Swagger |
|---|---|---|---|
| GET | /api/wishlist | customer | yes |
| POST | /api/wishlist | customer | yes |
| DELETE | /api/wishlist/:id | customer | no |
| POST | /api/wishlist/:id/move-to-cart | customer | no |

## Orders
| Method | Path | Role | Swagger |
|---|---|---|---|
| GET | /api/orders | customer | yes |
| POST | /api/orders | customer | yes |
| GET | /api/orders/:id | customer | yes |
| GET | /api/orders/:id/tracking | customer | yes |
| POST | /api/orders/:id/cancel | customer | yes |
| GET | /api/seller/orders | seller | no |
| PATCH | /api/seller/orders/:id/status | seller (confirmed/packed/shipped) | no |
| GET | /api/admin/orders | admin | no |
| GET | /api/admin/orders/:id | admin | no |
| PATCH | /api/admin/orders/:id/status | admin | no |
| POST | /api/admin/orders/:id/cancel | admin | no |
| PATCH | /api/admin/orders/:id/payment | admin (paid/refunded) | no |

## Payments
| Method | Path | Role | Swagger |
|---|---|---|---|
| POST | /api/payments/init | customer | yes |
| POST | /api/payments/retry/:orderId | customer | yes |

## Reviews
| Method | Path | Role | Swagger |
|---|---|---|---|
| POST | /api/reviews | customer | yes |
| GET | /api/products/:slug/reviews | public | yes (as /products/{id}/reviews) |

## Notifications
| Method | Path | Role | Swagger |
|---|---|---|---|
| GET | /api/notifications | customer | yes |

## Shipping / Checkout
| Method | Path | Role | Swagger |
|---|---|---|---|
| GET | /api/shipping/calculate | customer | yes |
| GET | /api/checkout/summary | customer | yes |

## Seller application & profile
| Method | Path | Role | Swagger |
|---|---|---|---|
| POST | /api/seller/apply | customer/seller | no |
| GET | /api/seller/profile | seller (approved) | no |
| GET | /api/seller/dashboard | seller | yes |

## Admin users & dashboard
| Method | Path | Role | Swagger |
|---|---|---|---|
| GET | /api/admin/customers | admin | no |
| PATCH | /api/admin/customers/:id/active | admin | no |
| GET | /api/admin/sellers | admin | no |
| PATCH | /api/admin/sellers/:id/status | admin (approve/reject) | no |
| PATCH | /api/admin/sellers/:id/active | admin | no |
| GET | /api/admin/low-stock | admin | no |
| GET | /api/admin/dashboard | admin | yes |

## Addresses
| Method | Path | Role | Swagger |
|---|---|---|---|
| GET | /api/me/addresses | customer | yes |
| POST | /api/me/addresses | customer | yes |
| PATCH | /api/me/addresses/:id | customer | no |
| DELETE | /api/me/addresses/:id | customer | no |

## Profile
| Method | Path | Role | Swagger |
|---|---|---|---|
| GET | /api/me | customer | yes |
| PATCH | /api/me | customer | yes |

---

## Feature → endpoint existence table (brief requirements)

| Feature (brief) | Endpoint(s) | Status |
|---|---|---|
| Better Auth signup/signin | /api/auth/sign-up/email, /api/auth/sign-in/email | EXISTS |
| Better Auth social (Google) | /api/auth/sign-in/social | EXISTS (config-gated) |
| Role saved (customer/seller/admin) | via BA additional field + admin approval | EXISTS |
| Shop name saved | POST /api/seller/apply → seller_profiles | EXISTS |
| Image upload | Supabase Storage via /api/seller/products/:id/images | EXISTS (not ImgBB) |
| Seller product create/update/delete | /api/seller/products (POST/PATCH/DELETE) | EXISTS |
| Seller stock adjust | /api/seller/products/:id/stock | EXISTS |
| Seller orders list | /api/seller/orders | EXISTS |
| Seller order status update | PATCH /api/seller/orders/:id/status | EXISTS |
| Admin products CRUD | /api/admin/products (GET/POST/PATCH/DELETE) | EXISTS |
| Admin categories CRUD | /api/admin/categories (GET/POST/PATCH/DELETE) | EXISTS |
| Admin orders management | /api/admin/orders (+ status/payment/cancel) | EXISTS |
| Admin customers management | /api/admin/customers (+ active) | EXISTS |
| Admin sellers management | /api/admin/sellers (+ status/active) | EXISTS |
| Cart update/remove | PATCH/DELETE /api/cart/:id, DELETE /api/cart | EXISTS |
| Wishlist remove | DELETE /api/wishlist/:id | EXISTS |
| Wishlist → cart | POST /api/wishlist/:id/move-to-cart | EXISTS |
| Address update/delete | PATCH/DELETE /api/me/addresses/:id | EXISTS |
| Coupons | — | **MISSING** (no coupon table, routes, or logic anywhere) |

## Swagger gaps (exist in code, not in Swagger)
- /api/products/featured
- /api/admin/* (all admin routes)
- /api/seller/* (all seller routes except /seller/dashboard)
- /api/cart PATCH, DELETE :id, DELETE (clear)
- /api/wishlist DELETE :id, POST :id/move-to-cart
- /api/me/addresses PATCH, DELETE
- /api/me PATCH (listed but incomplete params)
- Better Auth /api/auth/* (entire group)

Swagger is therefore substantially incomplete; frontend should rely on this document and the route files, not Swagger. No frontend code written. Stop here.

## Additions (Steps 1-7)

- POST /api/uploads/image (auth), POST /api/uploads/images (seller/admin)
- PATCH /api/me (image URL validation for i.ibb.co / supabase host); GET /api/me returns shop info
- PATCH /api/seller/profile, GET /api/seller/orders/:id, /inventory/low-stock, /reviews, /earnings
- GET /api/shops/:slug, GET /api/shops/:slug/products
- POST /api/payments/status/:orderId, POST /api/payments/test-mobile/confirm
- Cart coupons: POST/DELETE /api/cart/coupon; Admin CRUD /api/admin/coupons
- Catalog: /products/suggest, /flash-deals, /new-arrivals, /best-sellers, /by-ids, /filters
- GET /api/config (public feature flags)
- Notifications unread count in GET /api/notifications
- Reviews PATCH/DELETE own; admin /api/admin/reviews
- Admin: /customers/:id, /sellers/:id, /products/:id/featured, /products/:id/approve, /orders/export.csv, /contact
- Contact: POST /api/contact, POST /api/newsletter/subscribe

Migrations added (not run, await approval): 013_seller_profile_extras, 014_coupons, 015_review_hidden, 016_contact_newsletter, 017_product_approval.