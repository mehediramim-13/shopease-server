import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";

export function isImgbbConfigured() {
  return Boolean(env.IMAGEBB_API_KEY);
}

export async function uploadToImgbb(buffer, filename = "image") {
  if (!isImgbbConfigured()) throw new ApiError(503, "Image upload is not configured");
  const form = new FormData();
  form.append("key", env.IMAGEBB_API_KEY);
  form.append("image", buffer.toString("base64"));
  form.append("name", filename);
  const res = await fetch("https://api.imgbb.com/1/upload", { method: "POST", body: form });
  const data = await res.json();
  if (!res.ok || !data?.success) throw new ApiError(502, data?.error?.message || "ImgBB upload failed");
  return {
    url: data.data.url,
    thumbUrl: data.data.thumb?.url || data.data.url,
    deleteUrl: data.data.delete_url || null,
  };
}
