import { fromNodeHeaders } from "better-auth/node";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const requireAuth = asyncHandler(async (req, _res, next) => {
  const session = await req.app.locals.auth.api.getSession({
    headers: fromNodeHeaders(req.headers),
  });
  if (!session?.user) throw new ApiError(401, "Authentication required");
  if (session.user.isActive === false || session.user.is_active === false)
    throw new ApiError(403, "Account is inactive");
  req.user = session.user;
  next();
});

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user || !roles.includes(req.user.role))
      return next(new ApiError(403, "Insufficient permissions"));
    next();
  };
}

export const requireApprovedSeller = (req, _res, next) => {
  if (req.user?.role !== "seller" || req.user?.sellerStatus !== "approved") {
    return next(new ApiError(403, "Approved seller account required"));
  }
  next();
};
