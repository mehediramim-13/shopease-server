import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";

let app;

beforeAll(async () => {
  Object.assign(process.env, {
    NODE_ENV: "test",
    PORT: "5000",
    BACKEND_URL: "http://localhost:5000",
    FRONTEND_URL: "http://localhost:3000",
    CORS_ORIGINS: "http://localhost:3000",
    DATABASE_URL: "postgresql://test:test@localhost:5432/test",
    DIRECT_URL: "postgresql://test:test@localhost:5432/test",
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    BETTER_AUTH_SECRET: "12345678901234567890123456789012",
    BETTER_AUTH_URL: "http://localhost:5000",
    GOOGLE_CLIENT_ID: "test-google-client-id",
    GOOGLE_CLIENT_SECRET: "test-google-client-secret",
    SSLCOMMERZ_STORE_ID: "sandbox-store",
    SSLCOMMERZ_STORE_PASSWORD: "sandbox-password",
    SSLCOMMERZ_IS_LIVE: "false",
    SSLCOMMERZ_SUCCESS_URL: "http://localhost:5000/api/payments/success",
    SSLCOMMERZ_FAIL_URL: "http://localhost:5000/api/payments/fail",
    SSLCOMMERZ_CANCEL_URL: "http://localhost:5000/api/payments/cancel",
    SSLCOMMERZ_IPN_URL: "https://example.com/api/payments/ipn",
    ADMIN_EMAIL: "admin@example.com",
    ADMIN_PASSWORD: "ChangeThisPassword123!",
    ADMIN_NAME: "Test Admin",
  });
  ({ default: app } = await import("../src/app.js"));
});

describe("HTTP application", () => {
  it("serves the OpenAPI definition", async () => {
    const response = await request(app).get("/api/docs/openapi.json");
    expect(response.status).toBe(200);
    expect(response.body.openapi).toBe("3.0.3");
    expect(response.body.paths["/orders"]).toBeDefined();
  });

  it("returns the standard response shape for unknown routes", async () => {
    const response = await request(app).get("/not-a-route");
    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({
      success: false,
      data: null,
    });
  });
});
