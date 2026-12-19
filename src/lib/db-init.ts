import { prisma, withRetry, isNonRetryableDbError } from "@/lib/prisma";

let _initialized = false;
let _initPromise: Promise<boolean> | null = null;
// Last permanent (non-retryable) DB failure reason, for diagnostics.
let _fatalError: string | null = null;
// Circuit breaker: when the provider (e.g. Neon transfer quota / suspended
// compute) refuses everything, remember it briefly so hot paths fail in
// microseconds instead of re-hanging for 25-60s per request. The breaker
// auto-reopens after the cooldown so recovery is detected automatically.
const BREAKER_COOLDOWN_MS = 60_000;
let _breakerOpenUntil = 0;

/** Human-readable reason for the last permanent DB failure, if any. */
export function getDbFatalError(): string | null {
  return _fatalError;
}

/**
 * True while the breaker is open (recently proven down). Callers should
 * degrade gracefully instead of issuing doomed queries.
 */
export function isDatabaseDown(): boolean {
  return Date.now() < _breakerOpenUntil;
}

function openBreaker(reason: string | null) {
  _fatalError = reason;
  _breakerOpenUntil = Date.now() + BREAKER_COOLDOWN_MS;
}

// Bump when runMigrations() changes so cold instances re-apply migrations
// exactly once, then skip them entirely (17+ DDL round-trips otherwise).
const SCHEMA_VERSION = "6";

async function getSchemaVersion(): Promise<string | null> {
  try {
    const rows = await prisma.$queryRaw<{ value: string }[]>`SELECT value FROM "Setting" WHERE key = 'db_schema_version' LIMIT 1`;
    return rows && rows[0] ? String(rows[0].value) : null;
  } catch {
    return null; // table may not exist yet
  }
}

async function setSchemaVersion(): Promise<void> {
  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Setting" ("id", "key", "value", "updatedAt") VALUES ($1, 'db_schema_version', $2, CURRENT_TIMESTAMP) ON CONFLICT ("key") DO UPDATE SET "value" = $2, "updatedAt" = CURRENT_TIMESTAMP`,
      `setting-schema-version`,
      SCHEMA_VERSION
    );
  } catch (e) {
    console.warn("[DB-INIT] Could not persist schema version:", e instanceof Error ? e.message : e);
  }
}

/**
 * Ensures the database tables exist. Promise-memoized: concurrent callers
 * share ONE init run instead of each re-running the migration suite in
 * parallel (which made cold-start login appear to hang).
 * Idempotent — safe to call multiple times.
 */
export function ensureDatabase(): Promise<boolean> {
  if (_initialized) return Promise.resolve(true);
  if (isDatabaseDown()) return Promise.resolve(false);
  if (!_initPromise) {
    _initPromise = initDatabase()
      .then((ok) => {
        if (!ok) {
          // Failed init must not be memoized forever — a later request may
          // succeed (e.g. Neon quota resets / compute resumes).
          _initPromise = null;
        }
        return ok;
      })
      .catch((err) => {
        // Allow the next request to retry a failed init
        _initPromise = null;
        throw err;
      });
  }
  return _initPromise;
}

async function initDatabase(): Promise<boolean> {
  // Check if DATABASE_URL is set
  if (!process.env.DATABASE_URL) {
    console.error("[DB-INIT] DATABASE_URL is not set.");
    return false;
  }

  // Step 1: Check if tables already exist (with retry)
  try {
    const t0 = Date.now();
    console.log("[DB-INIT] Checking database connection...");
    await withRetry(() => prisma.user.findFirst());
    console.log(`[DB-INIT] Connection ok in ${Date.now() - t0}ms.`);

    // Fast path: tables exist AND schema version matches → skip migrations.
    const version = await getSchemaVersion();
    if (version === SCHEMA_VERSION) {
      _initialized = true;
      console.log("[DB-INIT] Schema up-to-date (v" + SCHEMA_VERSION + "), migrations skipped.");
      return true;
    }

    console.log("[DB-INIT] Tables exist, running migrations...");
    await runMigrations();
    await setSchemaVersion();
    _initialized = true;
    console.log("[DB-INIT] Database ready.");
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[DB-INIT] Tables check failed:", msg);
    // Open the breaker on ANY init failure unless the error specifically
    // indicates schema drift (fixable by migrations). Connection-level
    // failures are NOT retryable: re-running the 17+ statement migration
    // sequence per request made cold renders hang for 25-60s during the
    // provider outage. The 60s breaker cooldown auto-retries recovery.
    const looksLikeSchemaDrift =
      /column|relation .* does not exist|table .* does not exist|type .* does not exist/i.test(msg);
    if (isNonRetryableDbError(err) || !looksLikeSchemaDrift) {
      openBreaker(msg);
      console.error("[DB-INIT] Breaker opened after init failure:", msg);
      return false;
    }
    // The check can fail due to a missing NEW column (schema drift between
    // the deployed database and the current Prisma client). Apply migrations
    // before giving up — runMigrations() uses idempotent IF NOT EXISTS DDL.
    try {
      console.log("[DB-INIT] Attempting migrations to fix schema drift...");
      await runMigrations();
      await withRetry(() => prisma.user.findFirst());
      await setSchemaVersion();
      _initialized = true;
      console.log("[DB-INIT] Database ready after migration recovery.");
      return true;
    } catch (recoverErr) {
      console.error("[DB-INIT] Migration recovery failed:", recoverErr);
    }
  }

  // Step 2: Create tables using raw SQL (PostgreSQL) with retry
  try {
    console.log("[DB-INIT] Creating tables...");
    await withRetry(() => createTables());

    // Step 3: Seed data
    await seedData();
    await setSchemaVersion();

    _initialized = true;
    return true;
  } catch (err) {
    console.error("[DB-INIT] Table creation failed:", err);
    openBreaker(err instanceof Error ? err.message : String(err));
    return false;
  }
}

async function createTables() {
  // User table
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "User" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
      "username" TEXT NOT NULL,
      "fullName" TEXT,
      "passwordHash" TEXT NOT NULL,
      "profilePhoto" TEXT,
      "role" TEXT NOT NULL DEFAULT 'admin',
      "active" BOOLEAN NOT NULL DEFAULT true,
      "tokenVersion" INTEGER NOT NULL DEFAULT 1,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL,
      CONSTRAINT "User_username_key" UNIQUE ("username")
    );
  `);

  // Channel table
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Channel" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
      "name" TEXT NOT NULL,
      "category" TEXT NOT NULL,
      "twitchUsername" TEXT NOT NULL,
      "thumbnail" TEXT,
      "description" TEXT,
      "liveStatus" TEXT NOT NULL DEFAULT 'automatic',
      "displayOrder" INTEGER NOT NULL DEFAULT 0,
      "active" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL
    );
  `);

  // Setting table
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Setting" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
      "key" TEXT NOT NULL,
      "value" TEXT NOT NULL,
      CONSTRAINT "Setting_key_key" UNIQUE ("key")
    );
  `);

  // Program table
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Program" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
      "channelId" TEXT NOT NULL,
      "title" TEXT NOT NULL,
      "date" TEXT NOT NULL,
      "startTime" TEXT NOT NULL,
      "endTime" TEXT NOT NULL,
      "description" TEXT,
      "thumbnail" TEXT,
      "status" TEXT NOT NULL DEFAULT 'scheduled',
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL,
      CONSTRAINT "Program_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);

  // Create index
  try {
    await prisma.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "Program_channelId_date_idx" ON "Program"("channelId", "date");
    `);
  } catch {
    // Index might already exist
  }

  // Subscriber table (anonymous) — IF NOT EXISTS only, never drop existing data
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Subscriber" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
      "anonymousId" TEXT NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "active" BOOLEAN NOT NULL DEFAULT true,
      CONSTRAINT "Subscriber_anonymousId_key" UNIQUE ("anonymousId")
    );
  `);

  // Replay table
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Replay" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
      "title" TEXT NOT NULL,
      "description" TEXT,
      "videoUrl" TEXT,
      "googleDriveId" TEXT,
      "googleDriveUrl" TEXT,
      "thumbnail" TEXT,
      "duration" INTEGER,
      "fileSize" BIGINT,
      "date" TEXT NOT NULL,
      "published" BOOLEAN NOT NULL DEFAULT false,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL
    );
  `);

  // Radio table
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "Radio" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
      "name" TEXT NOT NULL,
      "description" TEXT,
      "thumbnail" TEXT,
      "twitchUsername" TEXT,
      "category" TEXT NOT NULL DEFAULT 'general',
      "enabled" BOOLEAN NOT NULL DEFAULT true,
      "displayOrder" INTEGER NOT NULL DEFAULT 0,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL
    );
  `);

  console.log("[DB-INIT] Tables created successfully.");
}

async function runMigrations() {
  // Add tokenVersion column to User table (server-side session revocation).
  // Default 1 = instantly invalidates every token issued before this change.
  try {
    await prisma.$executeRawUnsafe(
      `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "tokenVersion" INTEGER NOT NULL DEFAULT 1;`
    );
  } catch {
    // Column might already exist
  }

  // Add profilePhoto column to User table if it doesn't exist
  try {
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "profilePhoto" TEXT;
    `);
  } catch {
    // Column might already exist
  }

  // Add lastLogin column to User table if it doesn't exist (User Management)
  try {
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lastLogin" TIMESTAMP(3);
    `);
  } catch {
    // Column might already exist
  }

  // Add updatedAt to Setting table if missing (used for image cache-busting)
  try {
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "Setting" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
    `);
  } catch {
    // Column might already exist
  }

  // Check if Subscriber table has the correct schema
  // If it has 'email' column instead of 'anonymousId', drop and recreate
  try {
    const hasEmailColumn = await prisma.$queryRaw`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'Subscriber' AND column_name = 'email'
      ) as exists
    `;
    
    const result = hasEmailColumn as { exists: boolean }[];
    if (result && result[0] && result[0].exists) {
      console.log("[DB-INIT] Subscriber table has old schema, recreating...");
      await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS "Subscriber" CASCADE;`);
    }
  } catch {
    // Table might not exist yet
  }

  // Create Subscriber table if it doesn't exist (new anonymous schema)
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "Subscriber" (
        "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
        "anonymousId" TEXT NOT NULL,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "active" BOOLEAN NOT NULL DEFAULT true,
        CONSTRAINT "Subscriber_anonymousId_key" UNIQUE ("anonymousId")
      );
    `);
  } catch {
    // Table might already exist
  }

  // Create Replay table if it doesn't exist
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "Replay" (
        "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
        "title" TEXT NOT NULL,
        "description" TEXT,
        "videoUrl" TEXT,
        "googleDriveId" TEXT,
        "googleDriveUrl" TEXT,
        "thumbnail" TEXT,
        "duration" INTEGER,
        "fileSize" BIGINT,
        "date" TEXT NOT NULL,
        "published" BOOLEAN NOT NULL DEFAULT false,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL
      );
    `);
  } catch {
    // Table might already exist
  }

  // Radio table
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "Radio" (
        "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
        "name" TEXT NOT NULL,
        "description" TEXT,
        "thumbnail" TEXT,
        "twitchUsername" TEXT,
        "category" TEXT NOT NULL DEFAULT 'general',
        "enabled" BOOLEAN NOT NULL DEFAULT true,
        "displayOrder" INTEGER NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL
      );
    `);
  } catch {
    // Table might already exist
  }

  // Add twitchUsername column to Radio table if it doesn't exist
  try {
    await prisma.$executeRawUnsafe(`ALTER TABLE "Radio" ADD COLUMN IF NOT EXISTS "twitchUsername" TEXT;`);
  } catch {
    // Column might already exist
  }

  // Drop streamUrl column from Radio table if it exists (migrated to Twitch-based playback)
  try {
    await prisma.$executeRawUnsafe(`ALTER TABLE "Radio" DROP COLUMN IF EXISTS "streamUrl";`);
  } catch {
    // Column might not exist
  }

  // Add Google Drive columns to Replay table if they don't exist
  try {
    await prisma.$executeRawUnsafe(`ALTER TABLE "Replay" ADD COLUMN IF NOT EXISTS "googleDriveId" TEXT;`);
  } catch {
    // Column might already exist
  }
  try {
    await prisma.$executeRawUnsafe(`ALTER TABLE "Replay" ADD COLUMN IF NOT EXISTS "googleDriveUrl" TEXT;`);
  } catch {
    // Column might already exist
  }

  // Add YouTube broadcast ID column to Program table for YouTube scheduled streams integration
  try {
    await prisma.$executeRawUnsafe(`ALTER TABLE "Program" ADD COLUMN IF NOT EXISTS "youtubeBroadcastId" TEXT;`);
  } catch {
    // Column might already exist
  }

  // Add YouTube URL column to Program table
  try {
    await prisma.$executeRawUnsafe(`ALTER TABLE "Program" ADD COLUMN IF NOT EXISTS "youtubeUrl" TEXT;`);
  } catch {
    // Column might already exist
  }

  // Create QuranAudio table if it doesn't exist
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "QuranAudio" (
        "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
        "surahName" TEXT NOT NULL,
        "surahNumber" INTEGER NOT NULL,
        "ayahNumber" INTEGER NOT NULL,
        "reciterName" TEXT NOT NULL,
        "fileName" TEXT NOT NULL,
        "fileSize" BIGINT,
        "duration" INTEGER,
        "googleDriveId" TEXT NOT NULL,
        "googleDriveUrl" TEXT,
        "status" TEXT NOT NULL DEFAULT 'active',
        "uploadedBy" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL,
        CONSTRAINT "QuranAudio_surahNumber_ayahNumber_reciterName_key" UNIQUE ("surahNumber", "ayahNumber", "reciterName")
      );
    `);
  } catch {
    // Table might already exist
  }

  // Add audioType column to QuranAudio table if it doesn't exist
  try {
    await prisma.$executeRawUnsafe(`ALTER TABLE "QuranAudio" ADD COLUMN IF NOT EXISTS "audioType" TEXT NOT NULL DEFAULT 'ayah';`);
  } catch {
    // Column might already exist
  }

  // Create indexes for QuranAudio table
  try {
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "QuranAudio_surahNumber_ayahNumber_idx" ON "QuranAudio"("surahNumber", "ayahNumber");`);
  } catch {
    // Index might already exist
  }
  try {
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "QuranAudio_reciterName_idx" ON "QuranAudio"("reciterName");`);
  } catch {
    // Index might already exist
  }

  // ── Visitor Records (admin-only analytics) ─────────────────────────────
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "VisitorSession" (
        "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
        "userId" TEXT NOT NULL,
        "loginAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, 
        "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "logoutAt" TIMESTAMP(3),
        "status" TEXT NOT NULL DEFAULT 'active',
        "userAgent" TEXT,
        CONSTRAINT "VisitorSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);
  } catch {
    // Table might already exist
  }
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "VisitorActivity" (
        "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
        "sessionId" TEXT NOT NULL,
        "userId" TEXT NOT NULL,
        "feature" TEXT NOT NULL,
        "action" TEXT NOT NULL,
        "page" TEXT,
        "metadata" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "VisitorActivity_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "VisitorSession"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        CONSTRAINT "VisitorActivity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
      );
    `);
  } catch {
    // Table might not exist yet
  }
  // Indexes for fast admin queries at scale (spec §13)
  const vrIndexes = [
    `CREATE INDEX IF NOT EXISTS "VisitorSession_userId_loginAt_idx" ON "VisitorSession"("userId", "loginAt");`,
    `CREATE INDEX IF NOT EXISTS "VisitorSession_lastActivityAt_idx" ON "VisitorSession"("lastActivityAt");`,
    `CREATE INDEX IF NOT EXISTS "VisitorSession_status_idx" ON "VisitorSession"("status");`,
    `CREATE INDEX IF NOT EXISTS "VisitorActivity_userId_createdAt_idx" ON "VisitorActivity"("userId", "createdAt");`,
    `CREATE INDEX IF NOT EXISTS "VisitorActivity_sessionId_createdAt_idx" ON "VisitorActivity"("sessionId", "createdAt");`,
    `CREATE INDEX IF NOT EXISTS "VisitorActivity_createdAt_idx" ON "VisitorActivity"("createdAt");`,
    `CREATE INDEX IF NOT EXISTS "VisitorActivity_feature_idx" ON "VisitorActivity"("feature");`,
    `CREATE INDEX IF NOT EXISTS "VisitorActivity_action_idx" ON "VisitorActivity"("action");`,
  ];
  for (const ddl of vrIndexes) {
    try {
      await prisma.$executeRawUnsafe(ddl);
    } catch {
      // Index might already exist
    }
  }
  console.log("[DB-INIT] Visitor Records tables ready.");

  await runBroadcastPlatformMigrations();
}

async function seedData() {
  console.log("[DB-INIT] Seeding data...");

  // Seed owner account
  const existingOwner = await prisma.user.findFirst({ where: { role: "owner" } });
  if (!existingOwner) {
    // Owner credentials are NEVER hardcoded. Provide them via environment at
    // first-seed only; if absent, skip creating the owner (safer than seeding a
    // known password). An existing deployment already has its owner, so this
    // branch does not run in production.
    const ownerUsername = process.env.OWNER_INITIAL_USERNAME;
    const ownerPassword = process.env.OWNER_INITIAL_PASSWORD;
    if (ownerUsername && ownerPassword && ownerPassword.length >= 8) {
      const bcrypt = await import("bcryptjs");
      const passwordHash = await bcrypt.hash(ownerPassword, 10);
      await prisma.user.create({
        data: {
          username: ownerUsername,
          fullName: process.env.OWNER_INITIAL_FULLNAME || ownerUsername,
          passwordHash,
          role: "owner",
          active: true,
        },
      });
      console.log("[DB-INIT] Owner account created from environment variables.");
    } else {
      console.warn(
        "[DB-INIT] No owner account and OWNER_INITIAL_USERNAME/OWNER_INITIAL_PASSWORD not set — skipping owner seed. " +
          "Set these env vars once to bootstrap the owner, then remove them."
      );
    }
  }

  // Seed channels
  const channels = [
    { name: "TV1", category: "saluran-tv", twitchUsername: "tv1official", displayOrder: 1, description: "Saluran televisyen utama Radio Televisyen Malaysia" },
    { name: "TV2", category: "saluran-tv", twitchUsername: "tv2official", displayOrder: 2, description: "Saluran kedua Radio Televisyen Malaysia" },
    { name: "Okey", category: "saluran-tv", twitchUsername: "okeytv", displayOrder: 3, description: "Saluran hiburan dan maklumat untuk rakyat Malaysia" },
    { name: "Berita", category: "saluran-tv", twitchUsername: "beritartm", displayOrder: 4, description: "Saluran berita 24 jam Radio Televisyen Malaysia" },
    { name: "Sukan+", category: "saluran-tv", twitchUsername: "sukanplus", displayOrder: 5, description: "Saluran sukan dan aktiviti lasak" },
    { name: "Parlimen", category: "saluran-khas", twitchUsername: "parlimenrtm", displayOrder: 1, description: "Siaran langsung sidang Parlimen Malaysia" },
    { name: "RTM World", category: "saluran-khas", twitchUsername: "rtmworld", displayOrder: 2, description: "Saluran antarabangsa Radio Televisyen Malaysia" },
    { name: "Majlis Rasmi", category: "saluran-khas", twitchUsername: "majlisrasmi", displayOrder: 3, description: "Siaran majlis dan acara kerajaan" },
    { name: "Ibadah", category: "saluran-khas", twitchUsername: "ibadahrtm", displayOrder: 4, description: "Saluran program keagamaan dan kerohanian" },
  ];

  for (const ch of channels) {
    const existing = await prisma.channel.findFirst({ where: { name: ch.name } });
    if (!existing) {
      await prisma.channel.create({ data: { ...ch, active: true, liveStatus: "automatic" } });
    }
  }
  console.log("[DB-INIT] Channels seeded.");

  // Seed settings
  const settings = [
    { key: "site_name", value: "eBilikAgamaTV" },
    { key: "site_logo", value: "" },
    { key: "hero_title", value: "Siaran Langsung Televisyen Malaysia" },
    { key: "hero_description", value: "Tonton saluran televisyen Malaysia secara langsung. Semua saluran RTM di satu tempat." },
    { key: "hero_image", value: "" },
    { key: "saluran_tv_title", value: "Saluran TV" },
    { key: "saluran_khas_title", value: "Saluran Khas" },
    { key: "footer_text", value: "© 2026 eBilikAgamaTV. Hak cipta terpelihara." },
    { key: "contact_email", value: "" },
    { key: "social_facebook", value: "" },
    { key: "social_twitter", value: "" },
    { key: "social_youtube", value: "" },
    { key: "social_instagram", value: "" },
    { key: "social_tiktok", value: "" },
    { key: "social_whatsapp_group", value: "" },
    { key: "social_whatsapp_channel", value: "" },
  ];

  for (const s of settings) {
    const existing = await prisma.setting.findUnique({ where: { key: s.key } });
    if (!existing) {
      await prisma.setting.create({ data: s });
    }
  }
  console.log("[DB-INIT] Settings seeded.");

  // Seed sample programs for today
  const today = new Date().toISOString().split("T")[0];
  const tv1 = await prisma.channel.findFirst({ where: { name: "TV1" } });
  if (tv1) {
    const count = await prisma.program.count({ where: { channelId: tv1.id, date: today } });
    if (count === 0) {
      await prisma.program.createMany({
        data: [
          { channelId: tv1.id, title: "Berita Pagi", date: today, startTime: "06:00", endTime: "07:00", description: "Laporan berita pagi.", status: "finished" },
          { channelId: tv1.id, title: "Selamat Pagi Malaysia", date: today, startTime: "07:00", endTime: "09:00", description: "Program pagi interaktif.", status: "finished" },
          { channelId: tv1.id, title: "Berita Tengah Hari", date: today, startTime: "12:00", endTime: "13:00", description: "Laporan berita tengah hari.", status: "scheduled" },
          { channelId: tv1.id, title: "Buletin Utama", date: today, startTime: "20:00", endTime: "21:00", description: "Buletin berita utama RTM.", status: "scheduled" },
        ],
      });
      console.log("[DB-INIT] Sample programs seeded.");
    }
  }

  console.log("[DB-INIT] Seed complete.");
}

// ── Broadcast platform tables (schema v6) ───────────────────────────────────
// Proof-of-Play / Timeline / Audit / Incidents / Notifications / Emergency /
// Favorites. All idempotent IF NOT EXISTS; no existing table is touched.
// Metadata only — audio/video binaries never go in Neon (they stay on Drive).
async function runBroadcastPlatformMigrations() {
  const ddls: string[] = [
    // RadioPlayback (proof-of-play; eventId unique = idempotent retries)
    `CREATE TABLE IF NOT EXISTS "RadioPlayback" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
      "eventId" TEXT NOT NULL,
      "trackId" TEXT NOT NULL,
      "trackTitle" TEXT NOT NULL,
      "startedAt" TIMESTAMP(3) NOT NULL,
      "endedAt" TIMESTAMP(3),
      "durationPlayed" DOUBLE PRECISION NOT NULL DEFAULT 0,
      "expectedDuration" DOUBLE PRECISION NOT NULL DEFAULT 0,
      "expectedStartAt" TIMESTAMP(3),
      "expectedEndAt" TIMESTAMP(3),
      "status" TEXT NOT NULL DEFAULT 'playing',
      "interruptionReason" TEXT,
      "azanInterrupted" BOOLEAN NOT NULL DEFAULT false,
      "azanPrayer" TEXT,
      "sessionId" TEXT,
      "clientId" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "RadioPlayback_eventId_key" UNIQUE ("eventId")
    );`,
    `CREATE INDEX IF NOT EXISTS "RadioPlayback_trackId_startedAt_idx" ON "RadioPlayback"("trackId", "startedAt");`,
    `CREATE INDEX IF NOT EXISTS "RadioPlayback_startedAt_idx" ON "RadioPlayback"("startedAt");`,
    `CREATE INDEX IF NOT EXISTS "RadioPlayback_endedAt_idx" ON "RadioPlayback"("endedAt");`,
    `CREATE INDEX IF NOT EXISTS "RadioPlayback_status_idx" ON "RadioPlayback"("status");`,
    // TimelineEvent (black box: expected vs actual)
    `CREATE TABLE IF NOT EXISTS "TimelineEvent" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
      "eventId" TEXT NOT NULL,
      "kind" TEXT NOT NULL,
      "label" TEXT NOT NULL,
      "expectedAt" TIMESTAMP(3),
      "actualAt" TIMESTAMP(3) NOT NULL,
      "diffSeconds" DOUBLE PRECISION,
      "detail" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "TimelineEvent_eventId_key" UNIQUE ("eventId")
    );`,
    `CREATE INDEX IF NOT EXISTS "TimelineEvent_actualAt_idx" ON "TimelineEvent"("actualAt");`,
    `CREATE INDEX IF NOT EXISTS "TimelineEvent_kind_actualAt_idx" ON "TimelineEvent"("kind", "actualAt");`,
    // AuditLog (append-only admin audit)
    `CREATE TABLE IF NOT EXISTS "AuditLog" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
      "actorUserId" TEXT,
      "actorName" TEXT,
      "action" TEXT NOT NULL,
      "targetType" TEXT,
      "targetId" TEXT,
      "result" TEXT NOT NULL DEFAULT 'success',
      "metadata" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`,
    `CREATE INDEX IF NOT EXISTS "AuditLog_actorUserId_createdAt_idx" ON "AuditLog"("actorUserId", "createdAt");`,
    `CREATE INDEX IF NOT EXISTS "AuditLog_createdAt_idx" ON "AuditLog"("createdAt");`,
    `CREATE INDEX IF NOT EXISTS "AuditLog_action_idx" ON "AuditLog"("action");`,
    `CREATE INDEX IF NOT EXISTS "AuditLog_targetType_targetId_idx" ON "AuditLog"("targetType", "targetId");`,
    // Incident (deduped failures)
    `CREATE TABLE IF NOT EXISTS "Incident" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
      "signature" TEXT NOT NULL,
      "service" TEXT NOT NULL,
      "severity" TEXT NOT NULL DEFAULT 'warning',
      "message" TEXT NOT NULL,
      "status" TEXT NOT NULL DEFAULT 'open',
      "firstDetectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "lastDetectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "resolvedAt" TIMESTAMP(3),
      "occurrences" INTEGER NOT NULL DEFAULT 1,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL,
      CONSTRAINT "Incident_signature_key" UNIQUE ("signature")
    );`,
    `CREATE INDEX IF NOT EXISTS "Incident_status_lastDetectedAt_idx" ON "Incident"("status", "lastDetectedAt");`,
    `CREATE INDEX IF NOT EXISTS "Incident_service_idx" ON "Incident"("service");`,
    // Notification + read receipts
    `CREATE TABLE IF NOT EXISTS "Notification" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
      "title" TEXT NOT NULL,
      "message" TEXT NOT NULL,
      "targetAll" BOOLEAN NOT NULL DEFAULT true,
      "targetRole" TEXT,
      "userIds" TEXT,
      "feature" TEXT,
      "createdBy" TEXT,
      "createdByName" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "expiresAt" TIMESTAMP(3),
      "active" BOOLEAN NOT NULL DEFAULT true
    );`,
    `CREATE INDEX IF NOT EXISTS "Notification_createdAt_idx" ON "Notification"("createdAt");`,
    `CREATE INDEX IF NOT EXISTS "Notification_active_expiresAt_idx" ON "Notification"("active", "expiresAt");`,
    `CREATE TABLE IF NOT EXISTS "NotificationRead" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
      "notificationId" TEXT NOT NULL,
      "userId" TEXT NOT NULL,
      "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "NotificationRead_notificationId_userId_key" UNIQUE ("notificationId", "userId"),
      CONSTRAINT "NotificationRead_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE
    );`,
    `CREATE INDEX IF NOT EXISTS "NotificationRead_userId_idx" ON "NotificationRead"("userId");`,
    // EmergencyBroadcast
    `CREATE TABLE IF NOT EXISTS "EmergencyBroadcast" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
      "title" TEXT NOT NULL,
      "description" TEXT,
      "channelId" TEXT,
      "channelName" TEXT,
      "mediaType" TEXT NOT NULL DEFAULT 'program',
      "mediaRef" TEXT,
      "startsAt" TIMESTAMP(3) NOT NULL,
      "endsAt" TIMESTAMP(3) NOT NULL,
      "status" TEXT NOT NULL DEFAULT 'scheduled',
      "activatedAt" TIMESTAMP(3),
      "stoppedAt" TIMESTAMP(3),
      "stoppedReason" TEXT,
      "createdBy" TEXT,
      "createdByName" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL
    );`,
    `CREATE INDEX IF NOT EXISTS "EmergencyBroadcast_status_startsAt_idx" ON "EmergencyBroadcast"("status", "startsAt");`,
    `CREATE INDEX IF NOT EXISTS "EmergencyBroadcast_startsAt_endsAt_idx" ON "EmergencyBroadcast"("startsAt", "endsAt");`,
    // UserFavorite
    `CREATE TABLE IF NOT EXISTS "UserFavorite" (
      "id" TEXT NOT NULL PRIMARY KEY DEFAULT '',
      "userId" TEXT NOT NULL,
      "itemType" TEXT NOT NULL,
      "itemId" TEXT NOT NULL,
      "title" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "UserFavorite_userId_itemType_itemId_key" UNIQUE ("userId", "itemType", "itemId")
    );`,
    `CREATE INDEX IF NOT EXISTS "UserFavorite_userId_itemType_idx" ON "UserFavorite"("userId", "itemType");`,
    // Program recurrence (EPG §10) — nullable columns, existing rows untouched
    `ALTER TABLE "Program" ADD COLUMN IF NOT EXISTS "recurrence" TEXT;`, // none|daily|weekly
    `ALTER TABLE "Program" ADD COLUMN IF NOT EXISTS "recurrenceWeekday" INTEGER;`, // 0-6 when weekly
    `ALTER TABLE "Program" ADD COLUMN IF NOT EXISTS "recurrenceUntil" TEXT;`, // YYYY-MM-DD
    `ALTER TABLE "Program" ADD COLUMN IF NOT EXISTS "parentId" TEXT;`, // template id for expanded instances
    `CREATE INDEX IF NOT EXISTS "Program_parentId_idx" ON "Program"("parentId");`,
  ];
  for (const ddl of ddls) {
    try {
      await prisma.$executeRawUnsafe(ddl);
    } catch {
      // Already exists — idempotent by design.
    }
  }
  console.log("[DB-INIT] Broadcast platform tables ready (v6).");
}
