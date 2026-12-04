import { checkDatabase } from "../config/db.js";
import { sendSuccess } from "../utils/response.js";

export async function health(_req, res) {
  const connectedAt = await checkDatabase();
  return sendSuccess(
    res,
    { status: "ok", database: "connected", connectedAt },
    "ShopEase API is healthy",
  );
}
