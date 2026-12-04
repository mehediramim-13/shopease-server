#!/usr/bin/env node
/**
 * fetchFromShop.js
 *
 * Fills `products.images` with 2-3 real photos of the exact product model from
 * Star Tech Bangladesh (startech.com.bd), with Ryans (ryans.com) as a fallback.
 *
 * Why sitemap search instead of /product/search:
 *   startech.com.bd/robots.txt disallows "/product/search?*", so we never hit
 *   the search endpoint. The allowed sitemap.xml is used as an offline index.
 *
 * Default mode is --dry-run: DB is only read, Storage is only inspected and no
 * objects are uploaded. Use --apply to upload + write `images`.
 *
 * Usage:
 *   node scripts/fetchFromShop.js --dry-run --only-empty --limit=20
 *   node scripts/fetchFromShop.js --apply --only-empty
 *   node scripts/fetchFromShop.js --apply --id=<uuid>
 *   node scripts/fetchFromShop.js --dry-run --limit=50
 *
 * Flags:
 *   --apply             write to Supabase Storage + products.images
 *   --dry-run           default; no DB/Storage writes
 *   --limit=N           process at most N products
 *   --only-empty        only products whose images array is empty
 *   --id=<uuid>         process a single product
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

const { Pool } = pg;
const here = path.dirname(fileURLToPath(import.meta.url));

// Match the rest of the project: try cwd, then server/.env, then workspace root.
dotenv.config();
if (!process.env.DATABASE_URL) dotenv.config({ path: path.resolve(here, "../../.env") });
if (!process.env.DATABASE_URL) dotenv.config({ path: path.resolve(here, "../../../.env") });

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

const argv = process.argv.slice(2);
const hasFlag = (name) => argv.includes(`--${name}`);
const argValue = (name) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};

const APPLY = hasFlag("apply");
const DRY_RUN = !APPLY;
const ONLY_EMPTY = hasFlag("only-empty");
const ONLY_ID = argValue("id");
const limitRaw = argValue("limit");
const LIMIT = limitRaw ? Number.parseInt(limitRaw, 10) : null;

if (limitRaw && (!Number.isFinite(LIMIT) || LIMIT <= 0)) {
  console.error(`Invalid --limit value: ${limitRaw}`);
  process.exit(1);
}

/* ------------------------------------------------------------------ */
/* Env                                                                 */
/* ------------------------------------------------------------------ */

const DATABASE_URL = process.env.DATABASE_URL;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const BUCKET = process.env.PRODUCTS_IMAGE_BUCKET || "products";

if (!DATABASE_URL || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error(
    "Missing required env: DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY",
  );
  process.exit(1);
}

const pool = new Pool({ connectionString: DATABASE_URL, max: 4 });
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

/* ------------------------------------------------------------------ */
/* HTTP helpers (robots-aware, polite, retrying)                       */
/* ------------------------------------------------------------------ */

const UA =
  "ShopEaseImageBot/1.0 (+https://shopease.local; contact: admin@shopease.local)";
const REQUEST_GAP_MS = 2000; // ~1 request every 2s, never faster than 1/s
const MAX_IMAGES = 3;
const MIN_DIMENSION = 400;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let lastRequestAt = 0;

async function politeFetch(url, options = {}) {
  const wait = REQUEST_GAP_MS - (Date.now() - lastRequestAt);
  if (wait > 0) await sleep(wait);

  const headers = {
    "User-Agent": UA,
    "Accept-Language": "en-US,en;q=0.9",
    ...(options.headers || {}),
  };

  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    lastRequestAt = Date.now();
    let res;
    try {
      res = await fetch(url, {
        ...options,
        headers,
        redirect: "follow",
        signal: AbortSignal.timeout(options.timeout ?? 30000),
      });
    } catch (error) {
      if (attempt < maxAttempts) {
        const backoff = 3000 * attempt;
        log(`  [retry] network error (${error.message}); waiting ${backoff}ms`);
        await sleep(backoff);
        continue;
      }
      throw error;
    }

    if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
      if (attempt < maxAttempts) {
        const retryAfter = Number.parseInt(res.headers.get("retry-after") || "", 10);
        const backoff =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? retryAfter * 1000
            : 3000 * attempt;
        log(`  [retry] HTTP ${res.status} for ${url}; waiting ${backoff}ms`);
        await sleep(backoff);
        continue;
      }
    }

    return res;
  }
}

function log(...args) {
  console.log(...args);
}
function warn(...args) {
  console.warn(...args);
}

/* ------------------------------------------------------------------ */
/* robots.txt                                                          */
/* ------------------------------------------------------------------ */

function parseRobots(text) {
  const rules = [];
  let applies = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const [rawKey, ...rest] = line.split(":");
    const key = rawKey.trim().toLowerCase();
    const value = rest.join(":").trim();
    if (key === "user-agent") {
      applies = value === "*" || value.toLowerCase().includes("shopease");
    } else if (key === "disallow" && applies && value) {
      rules.push(value);
    }
  }
  return rules;
}

function isDisallowed(urlString, rules) {
  let pathname;
  try {
    pathname = new URL(urlString).pathname + new URL(urlString).search;
  } catch {
    return false;
  }
  for (const rule of rules) {
    if (rule === "/") return true;
    const clean = rule.replace(/\*$/, "");
    if (pathname === clean || pathname.startsWith(clean)) return true;
  }
  return false;
}

let startechRobots = [];

async function loadRobots() {
  try {
    const res = await politeFetch("https://www.startech.com.bd/robots.txt", {
      timeout: 15000,
    });
    if (!res.ok) {
      warn(`robots.txt returned HTTP ${res.status}; only using sitemap (allowed).`);
      return;
    }
    startechRobots = parseRobots(await res.text());
    log(`Star Tech robots.txt loaded (${startechRobots.length} disallow rules).`);
  } catch (error) {
    warn(`Could not load robots.txt (${error.message}); only using sitemap.`);
  }
}

/* ------------------------------------------------------------------ */
/* Star Tech sitemap index                                             */
/* ------------------------------------------------------------------ */

const BLOCKED_SLUGS = new Set([
  "component",
  "lifestyle",
  "brand",
  "offer",
  "information",
  "about-us",
  "contact-us",
  "blog",
  "gallery",
  "privacy-policy",
  "terms-and-conditions",
  "return-policy",
  "warranty-policy",
  "sitemap",
  "search",
  "login",
  "register",
  "cart",
  "checkout",
  "account",
  "compare",
  "wishlist",
]);

let sitemapIndex = null;

async function loadStartechSitemap() {
  if (sitemapIndex) return sitemapIndex;

  const sitemapUrl = "https://www.startech.com.bd/sitemap.xml";
  if (isDisallowed(sitemapUrl, startechRobots)) {
    throw new Error("sitemap.xml is disallowed by robots.txt");
  }

  log("Fetching Star Tech sitemap (allowed by robots.txt)...");
  const res = await politeFetch(sitemapUrl, { timeout: 60000 });
  if (!res.ok) throw new Error(`sitemap HTTP ${res.status}`);
  const xml = await res.text();

  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
  const items = [];
  for (const loc of locs) {
    let url;
    try {
      url = new URL(loc);
    } catch {
      continue;
    }
    if (!["www.startech.com.bd", "startech.com.bd"].includes(url.hostname)) continue;
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments.length !== 1) continue; // product pages are root-level slugs
    const slug = segments[0].toLowerCase();
    if (BLOCKED_SLUGS.has(slug)) continue;
    items.push({ url: `https://www.startech.com.bd/${slug}`, slug });
  }

  sitemapIndex = items;
  log(`Sitemap index: ${items.length} candidate product URLs.`);
  return items;
}

/* ------------------------------------------------------------------ */
/* Tokenization + exact-model matching                                 */
/* ------------------------------------------------------------------ */

const MODIFIER_TOKENS = new Set(["super", "ti", "xt", "evo"]);

// Variant tokens: if the shop name contains one of these but our title does
// not, it is a different SKU (e.g. D4 vs DDR5, V2 revision, Ti vs non-Ti).
const EXTRA_VARIANT_TOKENS = new Set([
  "d4",
  "d5",
  "v2",
  "v3",
  "v4",
  "ti",
  "super",
  "xt",
  "evo",
  "oc",
  "rgb",
  "max",
  "ultra",
]);

// Words that should never drive a match on their own.
const GENERIC_TOKENS = new Set([
  "gaming",
  "core",
  "laptop",
  "notebook",
  "processor",
  "cpu",
  "motherboard",
  "mainboard",
  "graphics",
  "card",
  "gpu",
  "psu",
  "power",
  "supply",
  "ssd",
  "nvme",
  "hdd",
  "ram",
  "memory",
  "desktop",
  "monitor",
  "phone",
  "smartphone",
  "tablet",
  "wireless",
  "bluetooth",
  "edition",
  "series",
  "gen",
  "generation",
  "inch",
  "with",
  "and",
  "for",
  "the",
  "atx",
  "matx",
  "itx",
  "am4",
  "am5",
  "lga",
  "pcie",
  "m2",
  "gold",
  "platinum",
  "bronze",
  "silver",
]);

// Brands whose shop names differ from our seed data.
const BRAND_ALIASES = {
  wd: ["wd", "western digital", "westerndigital"],
  "western digital": ["wd", "western digital", "westerndigital"],
  "g.skill": ["gskill", "g skill"],
  gskill: ["gskill", "g skill"],
  ugreen: ["ugreen"],
  "power guard": ["powerguard", "power guard"],
};

function rawTokens(value) {
  return (value || "")
    .toLowerCase()
    // "6000MT/s" -> "6000mt" so it normalizes to "6000" (no stray "s").
    .replace(/mt\s*\/\s*s/g, "mt")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function normalizeToken(token) {
  // 6000MT/s -> 6000, 6000MHz -> 6000, 3200mts -> 3200
  let m = token.match(/^(\d+)(mhz|mts|mt)$/);
  if (m) return m[1];
  // 16GB -> 16g, 1TB -> 1t (shop titles vary between 16G / 16GB)
  m = token.match(/^(\d+)(gb|tb)$/);
  if (m) return m[1] + m[2][0];
  return token;
}

function tokenize(value) {
  return rawTokens(value).map(normalizeToken);
}

function compact(value) {
  return (value || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function isKeyToken(token) {
  return /\d/.test(token) || MODIFIER_TOKENS.has(token);
}

function keyTokensFor(title, brand) {
  const brandTokens = new Set(tokenize(brand));
  const keys = [];
  for (const token of tokenize(title)) {
    if (brandTokens.has(token)) continue;
    if (!isKeyToken(token)) continue;
    if (!keys.includes(token)) keys.push(token);
  }
  return keys;
}

/**
 * All distinctive model tokens in our title (brand + generic category words
 * removed). Unlike keyTokensFor(), this keeps non-numeric model names such as
 * "NeoECO", "Vengeance", "TUF", "Dual", "Ventus", "Flare".
 */
function modelTokensFor(title, brand) {
  const brandTokens = new Set(tokenize(brand));
  const tokens = [];
  for (const token of tokenize(title)) {
    if (brandTokens.has(token)) continue;
    if (GENERIC_TOKENS.has(token)) continue;
    if (!tokens.includes(token)) tokens.push(token);
  }
  return tokens;
}

function tokenPresent(key, candidateTokens, candidateCompact) {
  if (candidateTokens.includes(key)) return true;
  // Alphanumeric model tokens can be glued together in slugs/titles
  // (e.g. "32GB" vs "32 GB", "B650M" stays a distinct token).
  if (/[a-z]/.test(key) && /\d/.test(key)) {
    return candidateCompact.includes(key);
  }
  return false;
}

function brandMatches(brand, candidateBrand, candidateName) {
  if (!brand) return true;
  const wantedList = [brand, ...(BRAND_ALIASES[brand.toLowerCase()] || [])];
  const wantedCompacts = wantedList.map(compact).filter(Boolean);
  const haystacks = [compact(candidateBrand), compact(candidateName)].filter(
    Boolean,
  );
  for (const wanted of wantedCompacts) {
    for (const haystack of haystacks) {
      if (haystack.includes(wanted)) return true;
    }
  }
  return false;
}

/** Broad product type derived from our title, used to avoid cross-category hits. */
function productType(title) {
  const t = (title || "").toLowerCase();
  if (/\bprocessor\b|\bcpu\b/.test(t)) return "processor";
  if (/\bmotherboard\b|\bmainboard\b/.test(t)) return "motherboard";
  if (/\bgraphics card\b|\bgpu\b|\bgeforce\b|\bradeon\b/.test(t)) return "gpu";
  if (/\bnvme\b|\bssd\b/.test(t)) return "ssd";
  if (/\bhdd\b|\bhard drive\b/.test(t)) return "hdd";
  if (/\bpsu\b|\bpower supply\b/.test(t)) return "psu";
  if (/\bddr[45]\b|\bram\b|\bmemory\b/.test(t)) return "ram";
  if (/\blaptop\b|\bnotebook\b/.test(t)) return "laptop";
  if (/\bmonitor\b/.test(t)) return "monitor";
  if (/\bphone\b|\bsmartphone\b/.test(t)) return "phone";
  return null;
}

function candidateMatchesType(type, name) {
  if (!type) return true;
  const n = (name || "").toLowerCase();
  switch (type) {
    case "processor":
      return (
        /\bprocessor\b|\bcpu\b/.test(n) &&
        !/\bgaming pc\b|\bdesktop pc\b|\bcomplete pc\b/.test(n)
      );
    case "motherboard":
      return /\bmotherboard\b|\bmainboard\b/.test(n);
    case "gpu":
      return /\bgraphics card\b|\bgpu\b|\bgeforce\b|\bradeon\b/.test(n);
    case "ssd":
      return /\bssd\b/.test(n) && !/\bhdd\b/.test(n);
    case "hdd":
      return /\bhdd\b|\bhard drive\b/.test(n);
    case "psu":
      return /\bpsu\b|\bpower supply\b/.test(n);
    case "ram":
      return /\bram\b|\bmemory\b/.test(n);
    case "laptop":
      return /\blaptop\b|\bnotebook\b/.test(n);
    case "monitor":
      return /\bmonitor\b/.test(n);
    case "phone":
      return /\bphone\b|\bsmartphone\b/.test(n);
    default:
      return true;
  }
}

function extraVariantConflict(modelTokens, candidateTokens) {
  const ours = new Set(modelTokens);
  for (const variant of EXTRA_VARIANT_TOKENS) {
    if (candidateTokens.includes(variant) && !ours.has(variant)) {
      return variant;
    }
  }
  return null;
}

/**
 * Reject a candidate that appends a model suffix we did not ask for.
 * Example: title "Ryzen 5 5600" must not accept "Ryzen 5 5600X";
 * title "RTX 4080" must not accept "RTX 4080 SUPER" (handled via modifiers).
 */
function suffixConflict(keys, candidateTokens) {
  const keySet = new Set(keys);
  for (const candidate of candidateTokens) {
    if (!/\d/.test(candidate)) continue;
    for (const key of keys) {
      if (key.length < 3) continue;
      if (candidate === key) continue;
      if (candidate.startsWith(key) && candidate.length > key.length) {
        const rest = candidate.slice(key.length);
        if (/^[a-z]{1,3}$/.test(rest) && !keySet.has(rest)) {
          return { candidate, key, rest };
        }
      }
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Candidate search over the sitemap                                   */
/* ------------------------------------------------------------------ */

function scoreCandidates(items, title, brand, keys) {
  const titleTokens = tokenize(title);
  const brandTokens = new Set(tokenize(brand));
  const brandCompacts = [
    compact(brand),
    ...(BRAND_ALIASES[(brand || "").toLowerCase()] || []).map(compact),
  ].filter(Boolean);
  const secondaryTokens = titleTokens.filter(
    (t) => !isKeyToken(t) && !GENERIC_TOKENS.has(t) && !brandTokens.has(t),
  );

  const scored = [];
  for (const item of items) {
    const slugCompact = item.slug.replace(/-/g, "");
    const slugTokens = item.slug.split("-").map(normalizeToken);

    let keyHits = 0;
    for (const key of keys) {
      if (slugTokens.includes(key) || slugCompact.includes(key)) keyHits++;
    }
    if (keyHits === 0) continue;

    let score = keyHits * 100;
    if (keys.length > 0 && keyHits === keys.length) score += 500;
    if (brandCompacts.some((b) => b && slugCompact.includes(b))) score += 300;
    for (const token of secondaryTokens) {
      if (slugTokens.includes(token) || slugCompact.includes(token)) score += 5;
    }
    // Prefer slugs that are close in length to the title (less extra noise).
    score -= Math.abs(item.slug.length - title.length) / 100;

    scored.push({ ...item, score, keyHits });
  }

  scored.sort((a, b) => b.score - a.score || a.slug.length - b.slug.length);
  return scored.slice(0, 6);
}

/* ------------------------------------------------------------------ */
/* Product page parsing (selectors verified from real HTML)             */
/* ------------------------------------------------------------------ */

function decodeHtml(value) {
  return (value || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(value) {
  return (value || "").replace(/<[^>]*>/g, " ");
}

function firstMatch(html, regex) {
  const match = html.match(regex);
  return match ? match[1] : "";
}

function extractGallery(html) {
  // Selector verified on real product pages:
  //   .images.product-images .product-img-holder a.thumbnail
  //   ul.thumbnails li a.thumbnail
  let region = html;
  const regionIndex = html.search(/class="[^"]*images product-images[^"]*"/i);
  if (regionIndex >= 0) region = html.slice(regionIndex, regionIndex + 40000);

  const hrefs = [];
  const patterns = [
    /<a\b[^>]*class="[^"]*\bthumbnail\b[^"]*"[^>]*href="([^"]+)"/gi,
    /<a\b[^>]*href="([^"]+)"[^>]*class="[^"]*\bthumbnail\b[^"]*"/gi,
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(region)) !== null) hrefs.push(match[1]);
  }

  // Main image fallback (img.main-img).
  const main =
    region.match(/<img\b[^>]*class="[^"]*\bmain-img\b[^"]*"[^>]*src="([^"]+)"/i) ||
    region.match(/<img\b[^>]*src="([^"]+)"[^>]*class="[^"]*\bmain-img\b[^"]*"/i);
  if (main) hrefs.unshift(main[1]);

  return [...new Set(hrefs.map((h) => h.replace(/&amp;/g, "&").trim()))].filter(
    Boolean,
  );
}

function parseProductPage(html) {
  const h1 = firstMatch(
    html,
    /<h1[^>]*class="[^"]*\bproduct-name\b[^"]*"[^>]*>([\s\S]*?)<\/h1>/i,
  );
  const ogTitle = firstMatch(
    html,
    /<meta[^>]+property="og:title"[^>]+content="([^"]*)"/i,
  );
  const rawName = h1 || ogTitle;
  const name = decodeHtml(stripTags(rawName))
    .replace(/\s*\|\s*Star Tech.*$/i, "")
    .trim();

  const brand = decodeHtml(
    firstMatch(html, /<meta[^>]+property="product:brand"[^>]+content="([^"]*)"/i),
  );

  const ogImage = firstMatch(
    html,
    /<meta[^>]+property="og:image"[^>]+content="([^"]*)"/i,
  );

  const isProduct =
    /property="product:brand"/i.test(html) ||
    /class="[^"]*\bproduct-name\b[^"]*"/i.test(html);

  return {
    name,
    brand,
    gallery: extractGallery(html),
    ogImage: decodeHtml(ogImage),
    isProduct,
  };
}

/* ------------------------------------------------------------------ */
/* Image validation + dimension parsing                                */
/* ------------------------------------------------------------------ */

function getImageSize(buffer) {
  if (!buffer || buffer.length < 12) return null;

  // PNG
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    if (buffer.length < 24) return null;
    return {
      width: buffer.readUInt32BE(16),
      height: buffer.readUInt32BE(20),
      type: "png",
    };
  }

  // GIF
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
    return {
      width: buffer.readUInt16LE(6),
      height: buffer.readUInt16LE(8),
      type: "gif",
    };
  }

  // JPEG
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buffer[offset + 1];
      if (marker === 0xff) {
        offset++;
        continue;
      }
      if (
        marker === 0xd8 ||
        marker === 0xd9 ||
        (marker >= 0xd0 && marker <= 0xd7)
      ) {
        offset += 2;
        continue;
      }
      const length = buffer.readUInt16BE(offset + 2);
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        return {
          width: buffer.readUInt16BE(offset + 7),
          height: buffer.readUInt16BE(offset + 5),
          type: "jpeg",
        };
      }
      offset += 2 + length;
    }
    return null;
  }

  // WebP
  if (
    buffer.length >= 16 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    const chunk = buffer.toString("ascii", 12, 16);
    if (chunk === "VP8 ") {
      if (buffer.length < 30) return null;
      return {
        width: buffer.readUInt16LE(26) & 0x3fff,
        height: buffer.readUInt16LE(28) & 0x3fff,
        type: "webp",
      };
    }
    if (chunk === "VP8L") {
      if (buffer.length < 25) return null;
      const b0 = buffer[21];
      const b1 = buffer[22];
      const b2 = buffer[23];
      const b3 = buffer[24];
      return {
        width: 1 + (((b1 & 0x3f) << 8) | b0),
        height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
        type: "webp",
      };
    }
    if (chunk === "VP8X") {
      if (buffer.length < 30) return null;
      return {
        width: 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16)),
        height: 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16)),
        type: "webp",
      };
    }
  }

  return null;
}

function largeVariant(url) {
  if (/-500x500(\.[a-z0-9]+)(\?.*)?$/i.test(url)) {
    return url.replace(/-500x500(\.[a-z0-9]+)/i, "-1200x1200$1");
  }
  if (/-(\d+)x(\d+)(\.[a-z0-9]+)(\?.*)?$/i.test(url)) {
    return url.replace(/-(\d+)x(\d+)(\.[a-z0-9]+)/i, "-1200x1200$3");
  }
  return url;
}

function isJunkImage(url) {
  return /logo|placeholder|no-?image|sprite|badge|favicon|payment|social/i.test(
    url,
  );
}

async function fetchAndValidateImage(url) {
  let res;
  try {
    res = await politeFetch(url, {
      timeout: 30000,
      headers: { Accept: "image/avif,image/webp,image/*,*/*;q=0.8" },
    });
  } catch (error) {
    return { ok: false, reason: `network ${error.message}` };
  }
  if (!res.ok) return { ok: false, reason: `HTTP ${res.status}` };

  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  if (!contentType.startsWith("image/")) {
    return { ok: false, reason: `content-type ${contentType || "unknown"}` };
  }

  let buffer;
  try {
    buffer = Buffer.from(await res.arrayBuffer());
  } catch (error) {
    return { ok: false, reason: `read ${error.message}` };
  }

  const size = getImageSize(buffer);
  if (!size) return { ok: false, reason: "could not read dimensions" };
  if (size.width < MIN_DIMENSION || size.height < MIN_DIMENSION) {
    return {
      ok: false,
      reason: `${size.width}x${size.height} smaller than ${MIN_DIMENSION}x${MIN_DIMENSION}`,
    };
  }

  return { ok: true, buffer, contentType, size };
}

/* ------------------------------------------------------------------ */
/* Per-product collection                                              */
/* ------------------------------------------------------------------ */

function absoluteUrl(raw, base) {
  try {
    return new URL(raw, base).toString();
  } catch {
    return null;
  }
}

function directoryOf(url) {
  try {
    const pathname = new URL(url).pathname;
    return pathname.slice(0, pathname.lastIndexOf("/"));
  } catch {
    return "";
  }
}

/**
 * Build sibling image URLs from a numbered gallery filename, e.g.
 * ".../board-ddr5-01-500x500.webp" -> ".../board-ddr5-01..05-500x500.webp".
 * Used when a shop gallery mixes images from a different variant folder.
 */
function siblingVariants(url, max = 5) {
  const match = url.match(/^(.*)-(\d{2,3})(-\d+x\d+\.[a-z0-9]+)$/i);
  if (!match) return [url];
  const [, prefix, index, suffix] = match;
  const width = index.length;
  const variants = [];
  for (let i = 1; i <= max; i++) {
    variants.push(`${prefix}-${String(i).padStart(width, "0")}${suffix}`);
  }
  if (!variants.includes(url)) variants.push(url);
  return variants;
}

async function collectImages(page, pageUrl, usedImages) {
  let candidates = [];
  for (const raw of page.gallery) {
    const absolute = absoluteUrl(raw, pageUrl);
    if (absolute && !isJunkImage(absolute)) candidates.push(absolute);
  }
  if (candidates.length === 0 && page.ogImage) {
    const absolute = absoluteUrl(page.ogImage, pageUrl);
    if (absolute && !isJunkImage(absolute)) candidates.push(absolute);
  }

  // Star Tech sometimes fills a variant page's gallery with images from a
  // different variant folder (e.g. DDR5 page showing D4 photos). When that
  // happens, try the first image's own numbered siblings first.
  if (candidates.length > 1) {
    const firstDirectory = directoryOf(candidates[0]);
    const mixedDirectories = candidates.some(
      (url) => directoryOf(url) !== firstDirectory,
    );
    if (mixedDirectories) {
      const siblings = siblingVariants(candidates[0]);
      const siblingSet = new Set(siblings);
      candidates = [
        ...siblings,
        ...candidates.filter((url) => !siblingSet.has(url)),
      ];
    }
  }

  const tried = new Set();
  const images = [];

  for (const candidate of candidates) {
    const variants = [largeVariant(candidate), candidate];
    let validated = null;
    for (const variant of variants) {
      if (tried.has(variant)) continue;
      tried.add(variant);
      const result = await fetchAndValidateImage(variant);
      if (result.ok) {
        validated = { url: variant, ...result };
        break;
      }
    }
    if (!validated) continue;
    if (usedImages.has(validated.url)) {
      log(`    skip duplicate image already used: ${validated.url}`);
      continue;
    }
    usedImages.add(validated.url);
    images.push(validated);
    if (images.length >= MAX_IMAGES) break;
  }

  return images;
}

async function matchOnStartech(product, sitemap, usedImages) {
  const keys = keyTokensFor(product.title, product.brand);
  const modelTokens = modelTokensFor(product.title, product.brand);
  const type = productType(product.title);
  if (keys.length === 0 || modelTokens.length === 0) {
    return { status: "not_found", reason: "no model tokens in title" };
  }

  const candidates = scoreCandidates(sitemap, product.title, product.brand, keys);
  if (candidates.length === 0) {
    return { status: "not_found", reason: "no sitemap candidates" };
  }

  let rejected = 0;
  const rejectionReasons = [];

  for (const candidate of candidates) {
    let res;
    try {
      res = await politeFetch(candidate.url, { timeout: 30000 });
    } catch (error) {
      rejected++;
      rejectionReasons.push(`${candidate.slug}: network ${error.message}`);
      continue;
    }
    if (!res.ok) {
      rejected++;
      rejectionReasons.push(`${candidate.slug}: HTTP ${res.status}`);
      continue;
    }

    const html = await res.text();
    const page = parseProductPage(html);
    if (!page.isProduct || !page.name) {
      rejected++;
      rejectionReasons.push(`${candidate.slug}: not a product page`);
      continue;
    }

    if (!brandMatches(product.brand, page.brand, page.name)) {
      rejected++;
      rejectionReasons.push(
        `${candidate.slug}: brand mismatch (${page.brand || "unknown"} vs ${product.brand})`,
      );
      continue;
    }

    if (!candidateMatchesType(type, page.name)) {
      rejected++;
      rejectionReasons.push(
        `${candidate.slug}: product type mismatch (${type}) in "${page.name}"`,
      );
      continue;
    }

    const candidateTokens = tokenize(page.name);
    const candidateCompact = compact(page.name);
    const missing = modelTokens.filter(
      (token) => !tokenPresent(token, candidateTokens, candidateCompact),
    );
    if (missing.length > 0) {
      rejected++;
      rejectionReasons.push(
        `${candidate.slug}: missing model tokens [${missing.join(", ")}] in "${page.name}"`,
      );
      continue;
    }

    const variantConflict = extraVariantConflict(modelTokens, candidateTokens);
    if (variantConflict) {
      rejected++;
      rejectionReasons.push(
        `${candidate.slug}: unexpected variant "${variantConflict}" in "${page.name}"`,
      );
      continue;
    }

    const conflict = suffixConflict(modelTokens, candidateTokens);
    if (conflict) {
      rejected++;
      rejectionReasons.push(
        `${candidate.slug}: model suffix conflict ${conflict.candidate} vs ${conflict.key}`,
      );
      continue;
    }

    const images = await collectImages(page, candidate.url, usedImages);
    if (images.length === 0) {
      return {
        status: "not_found",
        reason: `matched "${page.name}" but no valid images`,
        matchedTitle: page.name,
        shopUrl: candidate.url,
        rejectionReasons,
      };
    }

    return {
      status: "matched",
      matchedTitle: page.name,
      shopUrl: candidate.url,
      images,
      rejectionReasons,
    };
  }

  return {
    status: rejected > 0 ? "rejected_mismatch" : "not_found",
    reason: rejectionReasons.join("; "),
    rejectionReasons,
  };
}

/**
 * Ryans fallback.
 *
 * ryans.com is behind Cloudflare and returns 403 to this environment (including
 * /robots.txt), so its selectors cannot be verified. Per the task we must not
 * guess selectors, so this adapter refuses to scrape until Ryans is reachable.
 */
async function ryansFallback() {
  try {
    const res = await politeFetch("https://www.ryans.com/robots.txt", {
      timeout: 12000,
    });
    if (!res.ok) {
      return {
        available: false,
        reason: `robots.txt HTTP ${res.status} (Cloudflare/blocked)`,
      };
    }
  } catch (error) {
    return { available: false, reason: `robots.txt ${error.message}` };
  }
  return {
    available: false,
    reason: "robots reachable but Ryans selectors are unverified; not guessing",
  };
}

/* ------------------------------------------------------------------ */
/* Supabase Storage                                                    */
/* ------------------------------------------------------------------ */

async function ensureBucket() {
  let buckets;
  try {
    const { data, error } = await supabase.storage.listBuckets();
    if (error) throw error;
    buckets = data || [];
  } catch (error) {
    console.error(
      `\n[ERROR] Could not list Supabase Storage buckets.\n` +
        `Fix: verify SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY and storage permissions.\n` +
        `Details: ${error.message}\n`,
    );
    throw error;
  }

  const existing = buckets.find((bucket) => bucket.name === BUCKET);
  if (existing) {
    log(`Storage bucket "${BUCKET}" exists (public=${existing.public}).`);
    return;
  }

  if (DRY_RUN) {
    warn(
      `Storage bucket "${BUCKET}" does not exist. ` +
        `With --apply it would be created as public, 5MB limit, jpeg/png/webp.`,
    );
    return;
  }

  const { error } = await supabase.storage.createBucket(BUCKET, {
    public: true,
    fileSizeLimit: 5 * 1024 * 1024,
    allowedMimeTypes: ["image/jpeg", "image/png", "image/webp"],
  });
  if (error) {
    console.error(
      `\n[ERROR] Could not create bucket "${BUCKET}".\n` +
        `Fix: ensure the service-role key has storage admin rights, or create the bucket manually.\n` +
        `Details: ${error.message}\n`,
    );
    throw error;
  }
  log(`Storage bucket "${BUCKET}" created.`);
}

async function uploadProductImages(productId, images) {
  const publicUrls = [];
  for (let i = 0; i < images.length; i++) {
    const image = images[i];
    // Contract requires products/<id>/<n>.jpg. Star Tech serves WebP only, so
    // the bytes are uploaded as-is with the real content-type (image/webp);
    // browsers use the content-type, not the extension.
    const objectPath = `products/${productId}/${i + 1}.jpg`;
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(objectPath, image.buffer, {
        contentType: image.contentType || "image/jpeg",
        upsert: true,
      });
    if (error) {
      warn(`  Upload failed (${objectPath}): ${error.message}`);
      continue;
    }
    const { data } = supabase.storage.from(BUCKET).getPublicUrl(objectPath);
    publicUrls.push(data.publicUrl);
  }
  return publicUrls;
}

/* ------------------------------------------------------------------ */
/* Backup + report                                                     */
/* ------------------------------------------------------------------ */

function csvEscape(value) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function writeBackup(products) {
  const dir = path.resolve(here, "backups");
  fs.mkdirSync(dir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  let file = path.join(dir, `products_images_${stamp}.csv`);
  let counter = 1;
  while (fs.existsSync(file)) {
    file = path.join(dir, `products_images_${stamp}_${counter}.csv`);
    counter++;
  }

  const lines = ["id,title,brand,images_json"];
  for (const product of products) {
    lines.push(
      [
        csvEscape(product.id),
        csvEscape(product.title),
        csvEscape(product.brand),
        csvEscape(JSON.stringify(product.images || [])),
      ].join(","),
    );
  }
  fs.writeFileSync(file, lines.join("\n"), "utf8");
  return file;
}

function writeReport(rows) {
  const file = path.resolve(here, "report.csv");
  const lines = ["id,title,matched_shop_title,shop_url,image_urls,status"];
  for (const row of rows) {
    lines.push(
      [
        csvEscape(row.id),
        csvEscape(row.title),
        csvEscape(row.matchedTitle),
        csvEscape(row.shopUrl),
        csvEscape(row.imageUrls.join(" | ")),
        csvEscape(row.status),
      ].join(","),
    );
  }
  fs.writeFileSync(file, lines.join("\n"), "utf8");
  return file;
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

async function loadProducts() {
  const where = ["p.deleted_at IS NULL"];
  const params = [];

  if (ONLY_ID) {
    params.push(ONLY_ID);
    where.push(`p.id = $${params.length}`);
  }
  if (ONLY_EMPTY) {
    where.push(`(p.images IS NULL OR p.images = '[]'::jsonb)`);
  }

  let sql = `
    SELECT p.id, p.title, p.brand, p.images, c.name AS category_name
    FROM products p
    JOIN categories c ON c.id = p.category_id
    WHERE ${where.join(" AND ")}
    ORDER BY c.sort_order, p.title
  `;
  if (LIMIT) {
    params.push(LIMIT);
    sql += ` LIMIT $${params.length}`;
  }

  const { rows } = await pool.query(sql, params);
  return rows;
}

async function main() {
  log("=== fetchFromShop.js ===");
  log(
    `Mode: ${DRY_RUN ? "DRY-RUN (no DB/Storage writes)" : "APPLY (writes enabled)"}` +
      ` | only-empty=${ONLY_EMPTY} | limit=${LIMIT ?? "all"} | id=${ONLY_ID ?? "all"}`,
  );

  await loadRobots();
  await ensureBucket();

  const products = await loadProducts();
  log(`Selected ${products.length} product(s).`);
  if (products.length === 0) {
    log("Nothing to do.");
    await pool.end();
    return;
  }

  const backupFile = writeBackup(products);
  log(`Backup written: ${backupFile}`);

  const sitemap = await loadStartechSitemap();

  const ryans = await ryansFallback();
  log(
    ryans.available
      ? "Ryans fallback: available."
      : `Ryans fallback: unavailable (${ryans.reason}); using Star Tech only.`,
  );

  const usedImages = new Set();
  const reportRows = [];
  const summary = { matched: 0, not_found: 0, rejected_mismatch: 0 };

  for (let i = 0; i < products.length; i++) {
    const product = products[i];
    const prefix = `[${i + 1}/${products.length}]`;

    let result;
    try {
      result = await matchOnStartech(product, sitemap, usedImages);
    } catch (error) {
      result = { status: "not_found", reason: `error: ${error.message}` };
    }

    const imageUrls = (result.images || []).map((image) => image.url);
    let reportImages = imageUrls;

    if (result.status === "matched" && APPLY) {
      const uploaded = await uploadProductImages(product.id, result.images);
      if (uploaded.length > 0) {
        await pool.query(
          "UPDATE products SET images = $1::jsonb, updated_at = now() WHERE id = $2",
          [JSON.stringify(uploaded), product.id],
        );
        reportImages = uploaded;
        log(`  uploaded ${uploaded.length} image(s) and updated products.images`);
      } else {
        result.status = "not_found";
        result.reason = "image upload failed";
        reportImages = [];
      }
    }

    summary[result.status] = (summary[result.status] || 0) + 1;

    reportRows.push({
      id: product.id,
      title: product.title,
      matchedTitle: result.matchedTitle || "",
      shopUrl: result.shopUrl || "",
      imageUrls: reportImages,
      status: result.status,
    });

    log(
      `${prefix} ${result.status.toUpperCase()} | ${product.title}` +
        (result.matchedTitle ? ` -> "${result.matchedTitle}"` : "") +
        (imageUrls.length ? ` (${imageUrls.length} imgs)` : ""),
    );
    if (result.status !== "matched" && result.reason) {
      log(`    reason: ${result.reason}`);
    }
  }

  const reportFile = writeReport(reportRows);
  log(`\nReport written: ${reportFile}`);
  log("\n=== Summary ===");
  log(`matched:          ${summary.matched}`);
  log(`not_found:        ${summary.not_found}`);
  log(`rejected_mismatch: ${summary.rejected_mismatch}`);
  log(`mode:             ${DRY_RUN ? "dry-run" : "apply"}`);

  await pool.end();
}

main().catch(async (error) => {
  console.error("Fatal:", error);
  try {
    await pool.end();
  } catch {
    // ignore
  }
  process.exit(1);
});
