import { Router } from "express";
import { z } from "zod";
import multer from "multer";
import { requireAuth, requireRole } from "../auth/authMiddleware.js";
import { validate } from "../middlewares/validate.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendSuccess } from "../utils/response.js";
import { ApiError } from "../utils/ApiError.js";
import { uploadToImgbb } from "../services/imgbb.js";
import { uploadRateLimit } from "../middlewares/rateLimit.js";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 5 } });

function isAllowedImage(buffer) {
  // magic bytes
  if (buffer.length < 12) return false;
  // JPEG
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  // PNG
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
  // WebP: RIFF....WEBP
  if (buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
      buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50) return "image/webp";
  return false;
}

const router = Router();
router.use(requireAuth);

// single image
router.post(
  "/image",
  uploadRateLimit,
  upload.single("image"),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new ApiError(400, "image file is required");
    const mime = isAllowedImage(req.file.buffer);
    if (!mime) throw new ApiError(400, "Only JPEG, PNG, WebP images are allowed");
    const result = await uploadToImgbb(req.file.buffer, req.file.originalname);
    return sendSuccess(res, result, "Image uploaded", 201);
  }),
);

// multiple images (seller/admin)
router.post(
  "/images",
  requireRole("seller", "admin"),
  uploadRateLimit,
  upload.array("images", 5),
  asyncHandler(async (req, res) => {
    if (!req.files?.length) throw new ApiError(400, "At least one image is required");
    const results = [];
    for (const file of req.files) {
      const mime = isAllowedImage(file.buffer);
      if (!mime) throw new ApiError(400, "Only JPEG, PNG, WebP images are allowed");
      const r = await uploadToImgbb(file.buffer, file.originalname);
      results.push(r);
    }
    return sendSuccess(res, results, "Images uploaded", 201);
  }),
);

export const uploadsRouter = router;
