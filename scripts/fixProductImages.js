#!/usr/bin/env node
/**
 * One-time script to fix product images by fetching real, relevant images.
 *
 * Usage:
 *   node scripts/fixProductImages.js
 *   node scripts/fixProductImages.js --force
 *
 * Env (from .env, repo root or parent):
 *   DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 *   PRODUCTS_IMAGE_BUCKET (optional, default: "products")  <-- task says bucket "products"
 *   PEXELS_API_KEY (optional)
 *   UNSPLASH_ACCESS_KEY (optional)
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

const { Pool } = pg;
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config();
if (!process.env.DATABASE_URL) {
  dotenv.config({ path: path.resolve(here, "../../.env") });
}
if (!process.env.DATABASE_URL) {
  dotenv.config({ path: path.resolve(here, "../../../.env") });
}

const args = new Set(process.argv.slice(2));
const FORCE = args.has("--force");

const DATABASE_URL = process.env.DATABASE_URL;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const PRODUCTS_IMAGE_BUCKET = process.env.PRODUCTS_IMAGE_BUCKET || "products";
const PEXELS_API_KEY = process.env.PEXELS_API_KEY || "";
const UNSPLASH_ACCESS_KEY = process.env.UNSPLASH_ACCESS_KEY || "";

if (!DATABASE_URL || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error("Missing required env: DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
if (!PEXELS_API_KEY && !UNSPLASH_ACCESS_KEY) {
  console.warn(
    "Warning: No PEXELS_API_KEY or UNSPLASH_ACCESS_KEY set. Will rely more on Wikimedia/category searches (may be limited).",
  );
}

const pool = new Pool({ connectionString: DATABASE_URL });
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isPlaceholderUrl(url) {
  if (!url || typeof url !== "string") return true;
  return (
    url.includes("placehold.co") ||
    url.includes("via.placeholder.com") ||
    url.includes("dummyimage.com") ||
    url.includes("unsplash.it") // often not product-specific; treat cautiously
  );
}

async function headOkImage(url) {
  try {
    const res = await fetch(url, {
      method: "HEAD",
      redirect: "follow",
      signal: AbortSignal.timeout(15000),
      headers: { "User-Agent": "ShopEaseFixImages/1.0 (image validation)" },
    });
    if (!res.ok) return false;
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    return ct.startsWith("image/");
  } catch {
    return false;
  }
}

async function downloadImage(url) {
  const res = await fetch(url, {
    method: "GET",
    redirect: "follow",
    signal: AbortSignal.timeout(30000),
    headers: { "User-Agent": "ShopEaseFixImages/1.0 (image fetch)" },
  });
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);
  const ct = (res.headers.get("content-type") || "image/jpeg").toLowerCase();
  if (!ct.startsWith("image/")) throw new Error(`Not an image content-type: ${ct}`);
  const buf = Buffer.from(await res.arrayBuffer());
  return { buf, contentType: ct };
}

function extFromContentType(ct) {
  if (ct.includes("png")) return "png";
  if (ct.includes("webp")) return "webp";
  if (ct.includes("gif")) return "gif";
  return "jpg";
}

// --- Category -> keyword mapping (shown in logs / doc) ---
function buildSearchQuery(product) {
  const { title, brand, categorySlug, categoryName, specifications } = product;
  const comp = (specifications && specifications.Component) || "";
  const titleLower = (title || "").toLowerCase();

  // Product-specific first query
  const productQuery = [brand, title].filter(Boolean).join(" ").trim();

  // Category fallbacks
  let categoryQuery = "";
  if (categorySlug === "pc-components") {
    const c = String(comp).toLowerCase();
    if (c.includes("processor") || c.includes("cpu") || titleLower.includes("ryzen") || titleLower.includes("core i")) {
      categoryQuery = "computer processor cpu chip";
    } else if (c.includes("graphics") || c.includes("gpu") || titleLower.includes("geforce") || titleLower.includes("radeon") || titleLower.includes("rtx") || titleLower.includes("rx ")) {
      categoryQuery = "graphics card gpu";
    } else if (c.includes("motherboard")) {
      categoryQuery = "computer motherboard";
    } else if (c.includes("memory") || c.includes("ram") || titleLower.includes("ddr") || titleLower.includes("ram")) {
      categoryQuery = "ram memory module";
    } else if (c.includes("ssd") || c.includes("nvme") || c.includes("storage") || c.includes("hdd") || titleLower.includes("ssd") || titleLower.includes("nvme")) {
      categoryQuery = "ssd nvme storage drive";
    } else if (c.includes("power supply") || c.includes("psu") || titleLower.includes("psu") || titleLower.includes("watt")) {
      categoryQuery = "computer power supply";
    } else if (c.includes("cooler") || titleLower.includes("cooler")) {
      categoryQuery = "cpu cooler computer fan";
    } else {
      categoryQuery = "computer hardware component";
    }
  } else if (categorySlug === "laptops") {
    categoryQuery = "laptop computer";
  } else if (categorySlug === "mobile-phones") {
    categoryQuery = "smartphone mobile phone";
  } else if (categorySlug === "monitors") {
    categoryQuery = "computer monitor display";
  } else if (categorySlug === "accessories") {
    if (titleLower.includes("keyboard")) categoryQuery = "mechanical keyboard";
    else if (titleLower.includes("mouse") && !titleLower.includes("mouse pad")) categoryQuery = "computer mouse gaming";
    else if (titleLower.includes("webcam")) categoryQuery = "webcam computer";
    else if (titleLower.includes("cooling pad")) categoryQuery = "laptop cooling pad";
    else if (titleLower.includes("charger") || titleLower.includes("adapter")) categoryQuery = "usb c charger power adapter";
    else if (titleLower.includes("cable")) categoryQuery = "usb cable";
    else if (titleLower.includes("hub")) categoryQuery = "usb hub docking";
    else if (titleLower.includes("enclosure")) categoryQuery = "external drive enclosure";
    else categoryQuery = "computer accessories";
  } else if (categorySlug === "networking") {
    categoryQuery = "wifi router networking";
  } else if (categorySlug === "gaming") {
    if (titleLower.includes("headset")) categoryQuery = "gaming headset";
    else if (titleLower.includes("controller") || titleLower.includes("wheel")) categoryQuery = "gaming controller";
    else if (titleLower.includes("console") || titleLower.includes("playstation") || titleLower.includes("xbox") || titleLower.includes("switch")) categoryQuery = "gaming console";
    else if (titleLower.includes("mouse")) categoryQuery = "gaming mouse";
    else if (titleLower.includes("keyboard")) categoryQuery = "gaming keyboard";
    else categoryQuery = "gaming setup";
  } else if (categorySlug === "audio") {
    if (titleLower.includes("earbud") || titleLower.includes("airpods") || titleLower.includes("buds")) categoryQuery = "wireless earbuds";
    else if (titleLower.includes("headphone") || titleLower.includes("headset")) categoryQuery = "wireless headphones";
    else if (titleLower.includes("speaker")) categoryQuery = "bluetooth speaker";
    else if (titleLower.includes("microphone") || titleLower.includes("mic")) categoryQuery = "studio microphone";
    else categoryQuery = "audio headphones speaker";
  } else if (categorySlug === "cameras") {
    categoryQuery = "camera mirrorless dslr";
  } else if (categorySlug === "smart-home") {
    categoryQuery = "smart home device";
  } else if (categorySlug === "office-equipment") {
    if (titleLower.includes("printer")) categoryQuery = "office printer";
    else if (titleLower.includes("scanner")) categoryQuery = "document scanner";
    else if (titleLower.includes("ups")) categoryQuery = "ups battery backup";
    else categoryQuery = "office equipment";
  } else if (categorySlug === "gadgets") {
    if (titleLower.includes("watch") || titleLower.includes("smartwatch")) categoryQuery = "smartwatch";
    else if (titleLower.includes("power bank")) categoryQuery = "power bank";
    else if (titleLower.includes("kindle") || titleLower.includes("ebook")) categoryQuery = "e reader tablet";
    else categoryQuery = "tech gadget";
  } else {
    categoryQuery = categoryName || "product";
  }

  return { productQuery, categoryQuery };
}

// --- Search providers ---
async function searchPexels(query) {
  if (!PEXELS_API_KEY) return null;
  try {
    const url = new URL("https://api.pexels.com/v1/search");
    url.searchParams.set("query", query);
    url.searchParams.set("per_page", "5");
    const res = await fetch(url, { headers: { Authorization: PEXELS_API_KEY } });
    if (!res.ok) {
      console.warn(`  Pexels ${res.status} for "${query}"`);
      return null;
    }
    const json = await res.json();
    const photo = json.photos?.[0];
    if (!photo?.src?.large2x && !photo?.src?.large && !photo?.src?.original) return null;
    return photo.src.large2x || photo.src.large || photo.src.original;
  } catch (e) {
    console.warn(`  Pexels error: ${e.message}`);
    return null;
  }
}

async function searchUnsplash(query) {
  if (!UNSPLASH_ACCESS_KEY) return null;
  try {
    const url = new URL("https://api.unsplash.com/search/photos");
    url.searchParams.set("query", query);
    url.searchParams.set("per_page", "5");
    url.searchParams.set("orientation", "squarish");
    const res = await fetch(url, {
      headers: { Authorization: `Client-ID ${UNSPLASH_ACCESS_KEY}` },
    });
    if (!res.ok) {
      console.warn(`  Unsplash ${res.status} for "${query}"`);
      return null;
    }
    const json = await res.json();
    const photo = json.results?.[0];
    return photo?.urls?.regular || photo?.urls?.small || null;
  } catch (e) {
    console.warn(`  Unsplash error: ${e.message}`);
    return null;
  }
}

async function searchWikimedia(query) {
  try {
    const url = new URL("https://commons.wikimedia.org/w/api.php");
    url.searchParams.set("action", "query");
    url.searchParams.set("generator", "search");
    url.searchParams.set("gsrsearch", `filetype:bitmap ${query}`);
    url.searchParams.set("gsrnamespace", "6");
    url.searchParams.set("gsrlimit", "5");
    url.searchParams.set("prop", "imageinfo");
    url.searchParams.set("iiprop", "url|mime");
    url.searchParams.set("iiurlwidth", "1600");
    url.searchParams.set("format", "json");
    const res = await fetch(url, {
      headers: { "User-Agent": "ShopEaseFixImages/1.0 (https://github.com/shopease)" },
    });
    if (!res.ok) return null;
    const json = await res.json();
    const pages = Object.values(json.query?.pages || {});
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      if (info?.url && (info.mime || "").startsWith("image/")) return info.url;
    }
    return null;
  } catch (e) {
    console.warn(`  Wikimedia error: ${e.message}`);
    return null;
  }
}

async function findImageUrl(product) {
  const { productQuery, categoryQuery } = buildSearchQuery(product);

  // a) product-specific
  if (productQuery && productQuery.length >= 3) {
    let url = await searchPexels(productQuery);
    if (url) return { url, source: "pexels(product)" };
    url = await searchUnsplash(productQuery);
    if (url) return { url, source: "unsplash(product)" };
  }

  // b) category fallback
  if (categoryQuery) {
    let url = await searchPexels(categoryQuery);
    if (url) return { url, source: "pexels(category)" };
    url = await searchUnsplash(categoryQuery);
    if (url) return { url, source: "unsplash(category)" };
  }

  // c) Wikimedia fallback
  const wmQuery = categoryQuery || productQuery || product.categoryName || "product";
  const wmUrl = await searchWikimedia(wmQuery);
  if (wmUrl) return { url: wmUrl, source: "wikimedia(category)" };

  return null;
}

async function uploadToSupabase(productId, imageUrl) {
  const { buf, contentType } = await downloadImage(imageUrl);
  const ext = extFromContentType(contentType);
  const objectPath = `products/${productId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from(PRODUCTS_IMAGE_BUCKET).upload(objectPath, buf, {
    contentType,
    upsert: false,
  });
  if (error) throw new Error(`Supabase upload failed: ${error.message}`);
  const { data } = supabase.storage.from(PRODUCTS_IMAGE_BUCKET).getPublicUrl(objectPath);
  return data.publicUrl;
}

async function main() {
  console.log("=== ShopEase fixProductImages.js ===");
  console.log("Bucket (target):", PRODUCTS_IMAGE_BUCKET);
  console.log("Force mode:", FORCE);
  console.log("");

  const { rows: products } = await pool.query(`
    SELECT p.id, p.title AS name, p.brand, c.slug AS category_slug, c.name AS category_name, p.images, p.specifications
    FROM products p
    JOIN categories c ON c.id = p.category_id
    WHERE p.deleted_at IS NULL
    ORDER BY c.sort_order, p.title
  `);

  console.log(`Found ${products.length} products.\n`);

  const stats = {
    total: products.length,
    skippedValid: 0,
    updated: 0,
    failed: 0,
    bySource: {},
  };

  for (let i = 0; i < products.length; i++) {
    const p = products[i];
    const existing = Array.isArray(p.images) ? p.images : [];
    const first = existing[0] || "";

    if (!FORCE && existing.length > 0 && !isPlaceholderUrl(first)) {
      // Optionally verify it’s reachable; for speed, trust non-placeholder unless forced.
      // But task says “Skip products that already have a valid image…” — check HEAD.
      const ok = await headOkImage(first);
      if (ok) {
        console.log(`[${i + 1}/${products.length}] SKIP (valid existing) id=${p.id} name="${p.name}"`);
        stats.skippedValid += 1;
        await sleep(200);
        continue;
      }
    }

    try {
      const found = await findImageUrl({
        title: p.name,
        brand: p.brand,
        categorySlug: p.category_slug,
        categoryName: p.category_name,
        specifications: p.specifications || {},
      });

      if (!found?.url) {
        console.log(`[${i + 1}/${products.length}] FAIL (no image found) id=${p.id} name="${p.name}" category=${p.category_name}`);
        stats.failed += 1;
        await sleep(500);
        continue;
      }

      // Verify the found URL is an image
      const ok = await headOkImage(found.url);
      if (!ok) {
        console.log(`[${i + 1}/${products.length}] FAIL (HEAD not image/ok) id=${p.id} url=${found.url}`);
        stats.failed += 1;
        await sleep(500);
        continue;
      }

      // Download + upload to Supabase bucket "products"
      let finalUrl;
      try {
        finalUrl = await uploadToSupabase(p.id, found.url);
      } catch (uploadErr) {
        console.warn(`  Upload failed, falling back to original URL: ${uploadErr.message}`);
        finalUrl = found.url; // last resort: use original (but task prefers upload). We try upload first.
      }

      // Update DB: products.images = jsonb array with single URL
      // SQL (shown for reference): UPDATE products SET images = $1::jsonb WHERE id = $2
      const newImages = JSON.stringify([finalUrl]);
      await pool.query("UPDATE products SET images = $1::jsonb, updated_at = now() WHERE id = $2", [
        newImages,
        p.id,
      ]);

      stats.updated += 1;
      stats.bySource[found.source] = (stats.bySource[found.source] || 0) + 1;
      console.log(
        `[${i + 1}/${products.length}] OK id=${p.id} name="${p.name}" category=${p.category_name} source=${found.source} url=${finalUrl}`,
      );
    } catch (e) {
      console.log(`[${i + 1}/${products.length}] ERROR id=${p.id} name="${p.name}": ${e.message}`);
      stats.failed += 1;
    }

    await sleep(500);
  }

  console.log("\n=== Summary ===");
  console.log("Total products:", stats.total);
  console.log("Skipped (already had valid image, no --force):", stats.skippedValid);
  console.log("Updated:", stats.updated);
  console.log("Failed:", stats.failed);
  console.log("By source:", stats.bySource);
  console.log("\nSQL used to save (example):");
  console.log("  UPDATE products SET images = $1::jsonb, updated_at = now() WHERE id = $2;");
  console.log('  Example $1: ["https://<supabase>/storage/v1/object/public/products/...jpg"]');

  await pool.end();
}

main().catch((e) => {
  console.error("Fatal:", e);
  process.exit(1);
});
