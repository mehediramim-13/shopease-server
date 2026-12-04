import { ZodError } from "zod";
import { ApiError } from "../utils/ApiError.js";

export function errorHandler(error, _req, res, _next) {
  const isProduction = process.env.NODE_ENV === "production";
  if (error instanceof ZodError) {
    return res.status(400).json({
      success: false,
      message: "Request validation failed",
      data: null,
      errors: error.issues.map(({ path, message }) => ({
        path: path.join("."),
        message,
      })),
    });
  }
  const status =
    error instanceof ApiError ? error.statusCode : error.status || 500;
  if (status >= 500) console.error(error);
  return res.status(status).json({
    success: false,
    message:
      status >= 500 && isProduction ? "Internal server error" : error.message,
    data: null,
    ...(!isProduction && error.details ? { details: error.details } : {}),
  });
}
