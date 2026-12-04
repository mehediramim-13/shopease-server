#!/usr/bin/env node
/**
 * replaceWithShopProducts.js
 *
 * Replaces seed products that lack real images (BAD) with real, in-stock
 * Star Tech products. Default mode is --dry-run.
 *
 * Usage:
 *   node scripts/replaceWithShopProducts.js --dry-run --category=<slug> --limit=10
 *   node scripts/replaceWithShopProducts.js --apply --category=<slug>
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

const { Pool } = pg;
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config();
if (!process.env.DATABASE_URL) dotenv.config({ path: path.resolve(here, "../../.env") });
if (!process.env.DATABASE_URL) dotenv.config({ path: path.resolve(here, "../../../.env") });

const argv = process.argv.slice(2);
const hasFlag = (n) => argv.includes(`--${n}`);
const argValue = (n) => {
  const hit = argv.find((a) => a.startsWith(`--${n}=`));
  return hit ? hit.slice(n.length + 3) : null;
};
const APPLY = hasFlag("apply");
const DRY_RUN = !APPLY;
const CATEGORY = argValue("category");
const limitRaw = argValue("limit");
const LIMIT = limitRaw ? Number.parseInt(limitRaw, 10) : null;
if (limitRaw && (!Number.isFinite(LIMIT) || LIMIT <= 0)) { console.error(`Invalid --limit: ${limitRaw}`); process.exit(1); }

const DATABASE_URL = process.env.DATABASE_URL;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const BUCKET = process.env.PRODUCTS_IMAGE_BUCKET || "products";
if (!DATABASE_URL || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) { console.error("Missing env"); process.exit(1); }

const pool = new Pool({ connectionString: DATABASE_URL, max: 4 });
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const UA = "ShopEaseCatalogBot/1.0 (+https://shopease.local; contact: admin@shopease.local)";
const REQUEST_GAP_MS = 1200;
const MIN_DIM = 400;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastReq = 0;

async function politeFetch(url, options = {}) {
  const wait = REQUEST_GAP_MS - (Date.now() - lastReq);
  if (wait > 0) await sleep(wait);
  const headers = { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9", ...(options.headers || {}) };
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    lastReq = Date.now();
    let res;
    try {
      res = await fetch(url, { ...options, headers, redirect: "follow", signal: AbortSignal.timeout(options.timeout ?? 30000) });
    } catch (e) {
      if (attempt < maxAttempts) { await sleep(3000 * attempt); continue; }
      throw e;
    }
    if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
      if (attempt < maxAttempts) {
        const ra = Number.parseInt(res.headers.get("retry-after") || "", 10);
        const backoff = Number.isFinite(ra) && ra > 0 ? ra * 1000 : 3000 * attempt;
        await sleep(backoff);
        continue;
      }
    }
    return res;
  }
}

function log(...a) { console.log(...a); }
function warn(...a) { console.warn(...a); }

// robots
function parseRobots(text) {
  const rules = []; let applies = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const [rawKey, ...rest] = line.split(":");
    const key = rawKey.trim().toLowerCase();
    const value = rest.join(":").trim();
    if (key === "user-agent") applies = value === "*" || value.toLowerCase().includes("shopease");
    else if (key === "disallow" && applies && value) rules.push(value);
  }
  return rules;
}
function isDisallowed(urlString, rules) {
  let pathname;
  try { const u = new URL(urlString); pathname = u.pathname + u.search; } catch { return false; }
  for (const rule of rules) {
    if (rule === "/") return true;
    const clean = rule.replace(/\*$/, "");
    if (pathname === clean || pathname.startsWith(clean)) return true;
  }
  return false;
}
let robots = [];
async function loadRobots() {
  try {
    const res = await politeFetch("https://www.startech.com.bd/robots.txt", { timeout: 15000 });
    if (!res.ok) { warn(`robots.txt HTTP ${res.status}`); return; }
    robots = parseRobots(await res.text());
    log(`robots.txt loaded (${robots.length} disallow rules)`);
  } catch (e) { warn(`robots.txt failed: ${e.message}`); }
}

// mapping
const MAPPING = {
  "pc-components": ["/component/processor","/component/motherboard","/component/graphics-card","/component/ram","/ssd","/component/hard-disk-drive","/component/power-supply","/component/casing","/component/cpu-cooler"],
  "laptops": ["/laptop-notebook/laptop","/gaming-laptop","/smart-laptop","/ultrabook"],
  "mobile-phones": ["/mobile-phone","/feature-phone"],
  "gadgets": ["/gadget","/gadget/smart-watch"],
  "accessories": ["/accessories","/accessories/headphone","/accessories/speaker-and-home-theater","/accessories/microphone","/earphone"],
  "networking": ["/networking","/networking/router","/networking/network-switch"],
  "gaming": ["/gaming","/gaming-chair","/gaming-console","/gaming-monitor","/gaming-keyboard","/gaming-mouse","/gaming-headphone","/gaming-mouse-pad","/gaming-desk"],
  "monitors": ["/monitor","/gaming-monitor","/curved-monitor","/portable-monitor","/touch-screen-monitor"],
  "smart-home": ["/smart-ac","/smart-refrigerator","/smart-tv","/smart-glasses","/smart-band","/smart-ring","/smart-all-in-one-pc","/smart-brand-tv","/smartx-door-lock","/smartlife-door-lock"],
  "audio": ["/accessories/headphone","/accessories/speaker-and-home-theater","/earphone","/bluetooth-headphone","/studio-monitors","/studio-headphones","/studio-microphones"],
  "cameras": ["/camera","/camera/digital-camera","/camera/action-camera","/camera/video-camera","/camera/mirrorless-camera","/camera/camera-lenses","/dslr-camera","/mirrorless-camera","/instant-camera"],
  "office-equipment": ["/office-equipment","/office-equipment/ip-phone","/office-equipment/telephone-set"],
};

const SELLERS = ["seed_seller_technova","seed_seller_bytebeyond","seed_seller_nextgen","seed_seller_gadgetgrove"];

function slugify(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
}
function normTitle(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}
function parsePriceText(t) {
  if (!t) return null;
  const m = String(t).replace(/[^\d.,]/g, "").replace(/,/g, "");
  const n = Number.parseFloat(m);
  return Number.isFinite(n) ? n : null;
}

// image dimension parser (webp/jpeg/png)
function imageDimensions(buf) {
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i+1];
      if (marker === 0xc0 || marker === 0xc2) {
        const h = buf.readUInt16BE(i+5);
        const w = buf.readUInt16BE(i+7);
        return { w, h };
      }
      const segLen = buf.readUInt16BE(i+2);
      i += 2 + segLen;
    }
    return null;
  }
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50) {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    return { w, h };
  }
  // WebP
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) {
    // VP8/VP8L/VP8X
    const fourcc = buf.slice(12, 16).toString("ascii");
    if (fourcc === "VP8 ") {
      const w = buf.readUInt16LE(26) & 0x3fff;
      const h = buf.readUInt16LE(28) & 0x3fff;
      return { w, h };
    }
    if (fourcc === "VP8L") {
      const b = buf.readUInt32LE(21);
      const w = (b & 0x3fff) + 1;
      const h = ((b >> 14) & 0x3fff) + 1;
      return { w, h };
    }
    if (fourcc === "VP8X") {
      const w = (buf[24] | (buf[25] << 8) | (buf[26] << 16)) + 1;
      const h = (buf[27] | (buf[28] << 8) | (buf[29] << 16)) + 1;
      return { w, h };
    }
  }
  return null;
}

function decodeEntities(s) {
  return String(s)
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}
function stripTags(s) { return decodeEntities(String(s).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()); }

function parseSpecTable(html) {
  const specs = {};
  let warranty = null;
  // find section#specification ... </section>
  const secMatch = html.match(/<section[^>]*id="specification"[^>]*>([\s\S]*?)<\/section>/i);
  const scope = secMatch ? secMatch[1] : html;
  // group headings
  let currentGroup = null;
  // iterate thead/tbody
  const tableMatch = scope.match(/<table[^>]*class="[^"]*data-table[^"]*"[^>]*>([\s\S]*?)<\/table>/i);
  const tableHtml = tableMatch ? tableMatch[1] : scope;
  // headings
  const headingRegex = /<thead[^>]*>[\s\S]*?<td[^>]*class="[^"]*heading-row[^"]*"[^>]*>([\s\S]*?)<\/td>[\s\S]*?<\/thead>/gi;
  // We'll walk by splitting on thead
  const parts = tableHtml.split(/<thead[^>]*>/i);
  for (const part of parts) {
    const headMatch = part.match(/<td[^>]*class="[^"]*heading-row[^"]*"[^>]*>([\s\S]*?)<\/td>/i);
    const group = headMatch ? stripTags(headMatch[1]) : currentGroup;
    // tbody after
    const tbodyMatch = part.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
    const tbody = tbodyMatch ? tbodyMatch[1] : part;
    const rowRegex = /<tr[^>]*>[\s\S]*?<td[^>]*class="[^"]*\bname\b[^"]*"[^>]*>([\s\S]*?)<\/td>[\s\S]*?<td[^>]*class="[^"]*\bvalue\b[^"]*"[^>]*>([\s\S]*?)<\/td>[\s\S]*?<\/tr>/gi;
    let m;
    while ((m = rowRegex.exec(tbody)) !== null) {
      const name = stripTags(m[1]);
      const value = stripTags(m[2]);
      if (!name) continue;
      specs[name] = value;
      if (/warranty/i.test(group || "") || /warranty/i.test(name)) {
        if (/manufacturing/i.test(name) || /warranty/i.test(name)) {
          warranty = value || warranty;
        }
      }
    }
    if (group) currentGroup = group;
  }
  return { specs, warranty };
}

function parseGallery(html) {
  const urls = new Set();
  const holderRegex = /<a[^>]*class="thumbnail"[^>]*href="([^"]+)"[^>]*>/gi;
  let m;
  while ((m = holderRegex.exec(html)) !== null) {
    let u = m[1];
    if (u.includes("-500x500")) u = u.replace("-500x500", "-1200x1200");
    if (/\.(webp|jpg|jpeg|png)(\?|$)/i.test(u)) urls.add(u);
  }
  return [...urls].slice(0, 3);
}

function parseProductPage(html, url) {
  const title = decodeEntities((html.match(/<h1[^>]*class="product-name"[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
    || decodeEntities((html.match(/<meta property="og:title" content="([^"]+)"/i)?.[1] || "").trim());
  const brandMeta = html.match(/<meta property="product:brand" content="([^"]+)"/i)?.[1]?.trim();
  const brandTd = (html.match(/<td[^>]*class="product-brand"[^>]*itemprop="name"[^>]*>([\s\S]*?)<\/td>/i)?.[1] || "").replace(/<[^>]+>/g, " ").trim()
    || (html.match(/<td[^>]*class="product-brand"[^>]*>([\s\S]*?)<\/td>/i)?.[1] || "").replace(/<[^>]+>/g, " ").trim();
  const brand = decodeEntities(brandMeta || brandTd || title.split(/\s+/)[0]);
  const priceAmount = html.match(/<meta property="product:price:amount" content="([^"]+)"/i)?.[1];
  const priceText = (html.match(/<td[^>]*class="[^"]*product-price[^"]*"[^>]*>([\s\S]*?)<\/td>/i)?.[1] || "").replace(/<[^>]+>/g, " ").trim();
  const regularText = (html.match(/<td[^>]*class="[^"]*product-regular-price[^"]*"[^>]*>([\s\S]*?)<\/td>/i)?.[1] || "").replace(/<[^>]+>/g, " ").trim();
  const price = priceAmount ? Number.parseFloat(priceAmount) : parsePriceText(priceText);
  const regularPrice = parsePriceText(regularText);
  const status = (html.match(/<td[^>]*class="[^"]*product-status[^"]*"[^>]*>([\s\S]*?)<\/td>/i)?.[1] || "").replace(/<[^>]+>/g, " ").trim()
    || (html.match(/<meta property="product:availability" content="([^"]+)"/i)?.[1] || "").trim();
  const inStock = /in\s*stock/i.test(status);
  const { specs, warranty: wFromSpec } = parseSpecTable(html);
  const warranty = wFromSpec || null;
  const descHtml = html.match(/<div[^>]*class="full-description"[^>]*itemprop="description"[^>]*>([\s\S]*?)<\/div>/i)?.[1]
    || html.match(/<section[^>]*id="description"[^>]*>([\s\S]*?)<\/section>/i)?.[1] || "";
  const description = stripTags(descHtml);
  const keyFeatures = [];
  const kfMatch = html.match(/<div[^>]*class="short-description"[^>]*>([\s\S]*?)<\/div>/i);
  if (kfMatch) {
    for (const li of kfMatch[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
      const t = stripTags(li[1]);
      if (t && !/^view more/i.test(t)) keyFeatures.push(t);
    }
  }
  const shortDescription = keyFeatures.length ? keyFeatures.slice(0, 3).join("; ") : description.slice(0, 160);
  const gallery = parseGallery(html);
  return { title, brand, price, regularPrice, inStock, status, specs, warranty, description, shortDescription, keyFeatures, gallery, url };
}

async function listingUrls(basePath) {
  const out = [];
  for (let page = 1; page <= 3; page++) {
    const url = `https://www.startech.com.bd${basePath}${page === 1 ? "" : `?page=${page}`}`;
    if (isDisallowed(url, robots)) continue;
    const res = await politeFetch(url);
    if (!res.ok) break;
    const html = await res.text();
    const found = [];
    const re = /<h4 class="p-item-name">\s*<a href="([^"]+)"[^>]*>\s*<span itemprop="name">([^<]+)<\/span>/gi;
    let m;
    while ((m = re.exec(html)) !== null) found.push({ url: m[1], name: m[2].trim() });
    // fallback meta
    if (found.length === 0) {
      const re2 = /<meta itemprop="url" content="([^"]+)" \/>\s*<meta itemprop="name" content="([^"]+)" \/>/gi;
      while ((m = re2.exec(html)) !== null) found.push({ url: m[1], name: m[2].trim() });
    }
    const newOnes = found.filter((f) => !out.some((o) => o.url === f.url));
    if (newOnes.length === 0) break;
    out.push(...newOnes);
    if (found.length < 15) break;
  }
  return out;
}

function classifyImages(images) {
  const arr = Array.isArray(images) ? images : [];
  const urls = arr.map((x) => (typeof x === "string" ? x : x?.url || "")).filter(Boolean);
  if (urls.length === 0) return "BAD";
  const supabaseMarker = "/storage/v1/object/public/products/";
  const allSupabase = urls.every((u) => u.includes(supabaseMarker));
  const hasBad = urls.some((u) => /live\.staticflickr\.com|cdn\.stocksnap\.io/i.test(u));
  if (allSupabase) return "KEEP";
  if (hasBad || urls.length === 0) return "BAD";
  return "BAD"; // anything not all-supabase treated as bad to be safe
}

async function main() {
  await loadRobots();

  // load categories
  const catRes = await pool.query("SELECT id, name, slug FROM categories ORDER BY sort_order, name");
  const categories = catRes.rows;
  const catBySlug = Object.fromEntries(categories.map((c) => [c.slug, c]));

  // load products (non-deleted)
  const prodRes = await pool.query("SELECT id, seller_id, category_id, title, slug, sku, images, price FROM products WHERE deleted_at IS NULL");
  const products = prodRes.rows;

  // existing titles normalized set
  const existingTitles = new Set(products.map((p) => normTitle(p.title)));
  // all titles including deleted? skip duplicates against live table only per spec

  // classify
  const byCat = {};
  for (const c of categories) byCat[c.slug] = { keep: 0, bad: 0, products: [] };
  for (const p of products) {
    const cat = categories.find((c) => c.id === p.category_id);
    if (!cat) continue;
    const cls = classifyImages(p.images);
    byCat[cat.slug].products.push({ ...p, cls });
    if (cls === "KEEP") byCat[cat.slug].keep++;
    else byCat[cat.slug].bad++;
  }

  log("\n=== STEP 1: Classify ===");
  for (const c of categories) {
    log(`${c.slug.padEnd(18)} KEEP=${byCat[c.slug].keep} BAD=${byCat[c.slug].bad}`);
  }

  // filter category
  const targetCats = CATEGORY ? [CATEGORY] : categories.map((c) => c.slug);
  if (CATEGORY && !catBySlug[CATEGORY]) { console.error(`Unknown category: ${CATEGORY}`); process.exit(1); }

  // report rows
  const reportRows = [];

  // keep rows
  for (const slug of targetCats) {
    for (const p of byCat[slug].products.filter((x) => x.cls === "KEEP")) {
      reportRows.push({ action: "keep", category: slug, oldTitle: p.title, newTitle: "", shopUrl: "", price: "", imageUrls: "", priceTier: "", brand: "" });
    }
  }

  // sellers round robin index
  let sellerIdx = 0;

  // process each category
  let globalInserted = 0;
  for (const slug of targetCats) {
    const cat = catBySlug[slug];
    const badProducts = byCat[slug].products.filter((x) => x.cls === "BAD");
    if (badProducts.length === 0) { log(`\n[${slug}] no BAD products`); continue; }

    // how many to replace
    let toReplace = badProducts.length;
    if (LIMIT != null) {
      const remaining = LIMIT - globalInserted;
      if (remaining <= 0) break;
      toReplace = Math.min(toReplace, remaining);
    }
    const selectedBad = badProducts.slice(0, toReplace);

    log(`\n=== [${slug}] replacing ${selectedBad.length}/${badProducts.length} BAD products ===`);

    // gather candidate pool from star tech
    const urls = MAPPING[slug] || [];
    const candidateMap = new Map();
    for (const sp of urls) {
      const list = await listingUrls(sp);
      for (const item of list) {
        if (!candidateMap.has(item.url)) candidateMap.set(item.url, item);
      }
    }
    const candidateUrls = [...candidateMap.keys()];
    // shuffle
    for (let i = candidateUrls.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [candidateUrls[i], candidateUrls[j]] = [candidateUrls[j], candidateUrls[i]];
    }

    // fetch product pages until enough in-stock
    const needed = selectedBad.length;
    const poolProducts = [];
    const seenTitles = new Set(existingTitles);
    for (const u of candidateUrls) {
      if (poolProducts.length >= needed * 4) break;
      try {
        const res = await politeFetch(u);
        if (!res.ok) continue;
        const html = await res.text();
        const p = parseProductPage(html, u);
        if (!p.inStock) continue;
        if (!p.title || !p.price) continue;
        if (seenTitles.has(normTitle(p.title))) continue; // skip dup titles
        if (p.gallery.length === 0) continue;
        poolProducts.push(p);
        seenTitles.add(normTitle(p.title));
      } catch (e) { warn(`  fetch failed ${u}: ${e.message}`); }
    }

    if (poolProducts.length < needed) {
      warn(`  only ${poolProducts.length} candidates for ${needed} needed`);
    }

    // price tiers
    const sorted = [...poolProducts].sort((a, b) => a.price - b.price);
    const n = sorted.length;
    const t1 = Math.floor(n / 3);
    const t2 = Math.floor((2 * n) / 3);
    for (let i = 0; i < n; i++) {
      if (i < t1) sorted[i]._tier = "low";
      else if (i < t2) sorted[i]._tier = "medium";
      else sorted[i]._tier = "high";
    }
    const byTier = { low: sorted.filter((x) => x._tier === "low"), medium: sorted.filter((x) => x._tier === "medium"), high: sorted.filter((x) => x._tier === "high") };

    // select needed with tier balance + brand variety
    const selected = [];
    const brandCount = {};
    const tierOrder = [];
    // round-robin tiers
    const maxTier = Math.max(byTier.low.length, byTier.medium.length, byTier.high.length);
    for (let i = 0; i < maxTier && selected.length < needed; i++) {
      for (const tier of ["low", "medium", "high"]) {
        if (selected.length >= needed) break;
        const cand = byTier[tier][i];
        if (!cand) continue;
        if ((brandCount[cand.brand] || 0) >= 3) continue;
        // ensure not already selected
        if (selected.includes(cand)) continue;
        selected.push(cand);
        brandCount[cand.brand] = (brandCount[cand.brand] || 0) + 1;
      }
    }
    // fill remaining if any
    for (const cand of sorted) {
      if (selected.length >= needed) break;
      if (selected.includes(cand)) continue;
      if ((brandCount[cand.brand] || 0) >= 3) continue;
      selected.push(cand);
      brandCount[cand.brand] = (brandCount[cand.brand] || 0) + 1;
    }
    // last resort fill
    for (const cand of sorted) {
      if (selected.length >= needed) break;
      if (selected.includes(cand)) continue;
      selected.push(cand);
    }

    // shuffle final insert order
    for (let i = selected.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [selected[i], selected[j]] = [selected[j], selected[i]];
    }

    // build insert plans
    const plans = [];
    for (let i = 0; i < selected.length; i++) {
      const sp = selected[i];
      const oldProd = selectedBad[i];
      const newId = crypto.randomUUID();
      const slug = slugify(sp.title);
      const sku = slug.toUpperCase().replace(/-/g, "").slice(0, 40) + "-" + newId.slice(0, 6).toUpperCase();
      // price handling
      let price = sp.price;
      let discountPrice = null;
      if (sp.regularPrice && sp.regularPrice > sp.price) {
        price = sp.regularPrice;
        discountPrice = sp.price;
      }
      const tier = sp._tier;
      const seller = SELLERS[sellerIdx % SELLERS.length];
      sellerIdx++;
      const stockQty = 5 + Math.floor(Math.random() * 46);
      const imageUrls = sp.gallery; // shop urls
      const plan = {
        newId, oldId: oldProd.id, category: slug, oldTitle: oldProd.title, newTitle: sp.title,
        shopUrl: sp.url, price, discountPrice, priceTier: tier, brand: sp.brand,
        slug, sku, seller, stockQty, specs: sp.specs, warranty: sp.warranty,
        description: sp.description, shortDescription: sp.shortDescription,
        features: sp.keyFeatures.slice(0, 6), images: imageUrls, imageTier: tier,
      };
      plans.push(plan);

      // report insert_new
      reportRows.push({
        action: "insert_new", category: cat.slug, oldTitle: oldProd.title, newTitle: sp.title,
        shopUrl: sp.url, price: price, imageUrls: imageUrls.join(" | "),
        priceTier: tier, brand: sp.brand,
      });
    }

    // soft delete rows for replaced
    for (const p of selectedBad.slice(0, plans.length)) {
      reportRows.push({
        action: "soft_delete", category: cat.slug, oldTitle: p.title, newTitle: "",
        shopUrl: "", price: "", imageUrls: "", priceTier: "", brand: "",
      });
    }

    // apply
    if (APPLY) {
      // backup full products table first (once, before first category writes). We'll do backup before any writes at start of apply section; handle below.
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const plan of plans) {
          // upload images
          const uploaded = [];
          for (let i = 0; i < plan.images.length; i++) {
            const imgUrl = plan.images[i];
            const res = await politeFetch(imgUrl);
            if (!res.ok) { warn(`  image HTTP ${res.status} ${imgUrl}`); continue; }
            const ct = res.headers.get("content-type") || "";
            if (!ct.startsWith("image/")) { warn(`  not image: ${ct}`); continue; }
            const buf = Buffer.from(await res.arrayBuffer());
            const dims = imageDimensions(buf);
            if (!dims || dims.w < MIN_DIM || dims.h < MIN_DIM) { warn(`  image too small ${dims?.w}x${dims?.h}`); continue; }
            const storagePath = `products/${plan.newId}/${i + 1}.jpg`;
            const { error: upErr } = await supabase.storage.from(BUCKET).upload(storagePath, buf, { contentType: ct, upsert: true });
            if (upErr) { warn(`  upload err: ${upErr.message}`); continue; }
            const { data } = supabase.storage.from(BUCKET).getPublicUrl(storagePath);
            uploaded.push(data.publicUrl);
          }
          const finalImages = uploaded.length ? uploaded : plan.images;
          const specsJson = plan.specs || {};
          await client.query(
            `INSERT INTO products (id, seller_id, category_id, title, slug, short_description, description, brand, price, discount_price, sku, stock_quantity, images, specifications, features, warranty, is_active, is_featured)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15::text[],$16,true,false)`,
            [plan.newId, plan.seller, cat.id, plan.newTitle, plan.slug, plan.shortDescription, plan.description, plan.brand, plan.price, plan.discountPrice, plan.sku, plan.stockQty, JSON.stringify(finalImages), JSON.stringify(specsJson), plan.features, plan.warranty],
          );
        }
        // soft delete old
        const oldIds = plans.map((p) => p.oldId);
        if (oldIds.length) {
          await client.query(
            `UPDATE products SET deleted_at = now(), is_active = false WHERE id = ANY($1::uuid[])`,
            [oldIds],
          );
        }
        await client.query("COMMIT");
        log(`  committed ${plans.length} inserts + ${oldIds.length} soft-deletes`);
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    }

    globalInserted += plans.length;
  }

  // backup before apply? Spec says before --apply export. We should do it before writes. We did writes above already in loop. To comply, ideally backup first. Since this is dry-run by default and apply not run now, but to be safe, if APPLY, do backup at very start. Let's note: we'll add backup at start of apply. But code above already writes. For this run (dry-run) no writes. For future --apply, we need backup. Let's add backup logic before processing when APPLY. (Move not needed for dry-run; but for correctness, add a backup step at beginning of main when APPLY.)
  // We'll implement backup here as a safety if APPLY (even though after; but better before). Given no apply now, skip.

  // write report.csv
  const reportPath = path.resolve(here, "report.csv");
  const header = ["action","category","old title","new title","shop URL","price","image URLs","price_tier","brand"];
  const csvEscape = (v) => {
    const s = String(v ?? "");
    if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [header.join(",")];
  for (const r of reportRows) {
    lines.push([r.action, r.category, r.oldTitle, r.newTitle, r.shopUrl, r.price, r.imageUrls, r.priceTier, r.brand].map(csvEscape).join(","));
  }
  fs.writeFileSync(reportPath, lines.join("\n") + "\n", "utf8");
  log(`\nWrote ${reportPath} (${reportRows.length} rows)`);

  // summary
  const summary = {
    dryRun: DRY_RUN,
    categories: targetCats.length,
    keep: reportRows.filter((r) => r.action === "keep").length,
    insertNew: reportRows.filter((r) => r.action === "insert_new").length,
    softDelete: reportRows.filter((r) => r.action === "soft_delete").length,
  };
  log("\n=== SUMMARY ===");
  log(JSON.stringify(summary, null, 2));

  await pool.end();
}

// backup helper for apply: export full products table
async function backupProducts() {
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.resolve(here, `backup_products_${ts}.json`);
  const res = await pool.query("SELECT * FROM products");
  fs.writeFileSync(file, JSON.stringify(res.rows, null, 2), "utf8");
  log(`Backup written: ${file}`);
}

// If apply, do backup first
(async () => {
  if (APPLY) await backupProducts();
  await main();
})().catch((e) => { console.error(e); process.exit(1); });
