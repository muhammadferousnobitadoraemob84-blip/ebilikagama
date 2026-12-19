// ─────────────────────────────────────────────────────────────────────────────
// C3 migration: move base64 images out of PostgreSQL into Vercel Blob.
//
// WHY: images are currently stored as base64 `data:` URIs in Postgres text
// columns. Reading them transfers large payloads over the DB wire, inflating
// Neon egress/transfer (a driver of the intermittent "Connection lost" / 503
// outages) and bloating rows. This moves each image to Vercel Blob and replaces
// the DB value with the Blob URL. The app already serves URL-valued images
// directly (see src/lib/thumb-meta.ts / image-url.ts), so no app change is
// strictly required for reads after migration.
//
// SAFETY:
//   • DRY-RUN by default — prints what WOULD change and writes nothing.
//     Add `--apply` to perform the migration.
//   • Idempotent — only touches values that start with `data:`; URLs are left
//     alone, so re-running is safe.
//   • Never deletes rows; only replaces a base64 value with its Blob URL.
//   • Processes Replay.thumbnail, Setting.value (image settings), and
//     User.profilePhoto.
//
// PREREQUISITES:
//   1. A Vercel Blob store (Vercel → Storage → Blob) and its read/write token.
//   2. npm i @vercel/blob
//   3. Environment:  DATABASE_URL=<neon pooled url>  BLOB_READ_WRITE_TOKEN=<token>
//
// USAGE (from freebuff-stream/):
//   Dry run:  node scripts/migrate-images-to-blob.mjs
//   Apply:    node scripts/migrate-images-to-blob.mjs --apply
//
// Back up / snapshot the database (Neon branch) before running with --apply.
// ─────────────────────────────────────────────────────────────────────────────

import { PrismaClient } from "@prisma/client";

const APPLY = process.argv.includes("--apply");
const prisma = new PrismaClient();

// Image setting keys whose Setting.value may hold a base64 data URI.
const IMAGE_SETTING_KEYS = ["site_logo", "hero_image"];

function isDataUri(v) {
  return typeof v === "string" && v.startsWith("data:");
}

// data:<mime>;base64,<payload>  ->  { buffer, mime, ext }
function parseDataUri(uri) {
  const m = /^data:([^;]+);base64,(.*)$/s.exec(uri);
  if (!m) return null;
  const mime = m[1];
  const buffer = Buffer.from(m[2], "base64");
  const ext =
    mime === "image/png" ? "png"
    : mime === "image/webp" ? "webp"
    : mime === "image/jpeg" ? "jpg"
    : mime === "image/gif" ? "gif"
    : mime === "image/svg+xml" ? "svg"
    : "bin";
  return { buffer, mime, ext };
}

let put;
async function loadBlob() {
  if (!APPLY) return; // dry run never needs the SDK
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    throw new Error("BLOB_READ_WRITE_TOKEN is not set.");
  }
  try {
    ({ put } = await import("@vercel/blob"));
  } catch {
    throw new Error("Package @vercel/blob is not installed. Run: npm i @vercel/blob");
  }
}

async function upload(pathname, dataUri) {
  const parsed = parseDataUri(dataUri);
  if (!parsed) throw new Error("Unparseable data URI");
  if (!APPLY) return `[dry-run blob url for ${pathname} (${parsed.buffer.length} bytes)]`;
  const res = await put(`${pathname}.${parsed.ext}`, parsed.buffer, {
    access: "public",
    contentType: parsed.mime,
    addRandomSuffix: true,
    token: process.env.BLOB_READ_WRITE_TOKEN,
  });
  return res.url;
}

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set.");
  await loadBlob();

  console.log(`\n=== Image → Blob migration (${APPLY ? "APPLY" : "DRY-RUN"}) ===\n`);
  let migrated = 0;
  let skipped = 0;
  let failed = 0;

  // ── Replay thumbnails ──────────────────────────────────────────────
  const replays = await prisma.replay.findMany({ select: { id: true, thumbnail: true } });
  for (const r of replays) {
    if (!isDataUri(r.thumbnail)) { skipped++; continue; }
    try {
      const url = await upload(`replays/${r.id}`, r.thumbnail);
      if (APPLY) await prisma.replay.update({ where: { id: r.id }, data: { thumbnail: url } });
      console.log(`replay  ${r.id} -> ${url}`);
      migrated++;
    } catch (e) { failed++; console.error(`replay  ${r.id} FAILED: ${e.message}`); }
  }

  // ── Image settings (site_logo, hero_image) ─────────────────────────
  const settings = await prisma.setting.findMany({
    where: { key: { in: IMAGE_SETTING_KEYS } },
    select: { key: true, value: true },
  });
  for (const s of settings) {
    if (!isDataUri(s.value)) { skipped++; continue; }
    try {
      const url = await upload(`settings/${s.key}`, s.value);
      if (APPLY) await prisma.setting.update({ where: { key: s.key }, data: { value: url } });
      console.log(`setting ${s.key} -> ${url}`);
      migrated++;
    } catch (e) { failed++; console.error(`setting ${s.key} FAILED: ${e.message}`); }
  }

  // ── User profile photos ────────────────────────────────────────────
  const users = await prisma.user.findMany({ select: { id: true, profilePhoto: true } });
  for (const u of users) {
    if (!isDataUri(u.profilePhoto)) { skipped++; continue; }
    try {
      const url = await upload(`profiles/${u.id}`, u.profilePhoto);
      if (APPLY) await prisma.user.update({ where: { id: u.id }, data: { profilePhoto: url } });
      console.log(`user    ${u.id} -> ${url}`);
      migrated++;
    } catch (e) { failed++; console.error(`user    ${u.id} FAILED: ${e.message}`); }
  }

  console.log(
    `\n=== Done: ${migrated} ${APPLY ? "migrated" : "to migrate"}, ${skipped} skipped (not base64), ${failed} failed ===`
  );
  if (!APPLY) console.log("No changes written. Re-run with --apply to migrate.\n");
}

run()
  .catch((e) => { console.error("Migration error:", e); process.exitCode = 1; })
  .finally(async () => { await prisma.$disconnect(); });
