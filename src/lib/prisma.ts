import { PrismaClient } from "@prisma/client";

// The connection string comes exclusively from the DATABASE_URL environment
// variable. Credentials are NEVER hardcoded in source (a prior hardcoded Neon
// URL leaked the database password into the repository). Point DATABASE_URL at
// the correct Neon *pooled* database in the hosting environment; if a platform
// integration sets a wrong value, fix it there, not here.
//
// Guard against hijacking: the Vercel Neon/Postgres integration injects its OWN
// DATABASE_URL pointing at a separate, auto-provisioned database (empty/stale
// data). When PRIMARY_DATABASE_URL is provided it ALWAYS wins, so no platform
// integration can silently repoint production at the wrong database again. The
// value lives only in the environment — never hardcoded in source.
if (process.env.PRIMARY_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.PRIMARY_DATABASE_URL;
}

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL environment variable is required. " +
      "Set it in Vercel → Settings → Environment Variables (use the Neon pooled connection string)."
  );
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

// Cache PrismaClient across serverless warm invocations (production)
// Without this, every request creates a new connection, causing pool exhaustion
export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
    errorFormat: "minimal",
    // Connection pool settings for Neon serverless
    datasources: {
      db: {
        url: process.env.DATABASE_URL,
      },
    },
  });

globalForPrisma.prisma = prisma;

/**
 * Execute a database query with automatic retry logic.
 * Handles Neon free-tier cold starts (first connection after sleep takes 2-5s).
 */
/**
 * Errors that can never succeed on retry — rethrow immediately instead of
 * burning backoff time and hammering the database. Neon returns code 53000
 * when the project's monthly data-transfer quota is exhausted, and P1001/P2024
 * cover unreachable/suspended compute.
 */
export function isNonRetryableDbError(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? `${error.message} ${String((error as { code?: string }).code ?? "")}`
      : String(error);
  return (
    msg.includes("data transfer quota") ||
    msg.includes("exceeded the data transfer") ||
    msg.includes("53000") ||
    msg.includes("P1001") ||
    msg.includes("P2024") ||
    msg.includes("quota")
  );
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  maxRetries = 3,
  delayMs = 1500
): Promise<T> {
  let lastError: Error | null = null;
  
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      
      // Permanent failures (quota exhaustion, unreachable DB) will not get
      // better by retrying — surface them at once.
      if (isNonRetryableDbError(lastError)) {
        throw lastError;
      }
      
      if (attempt < maxRetries) {
        // Exponential backoff: 1.5s, 3s, 4.5s
        const waitTime = delayMs * attempt;
        console.log(`[RETRY] Attempt ${attempt}/${maxRetries} failed, retrying in ${waitTime}ms...`);
        await new Promise((resolve) => setTimeout(resolve, waitTime));
      }
    }
  }
  
  throw lastError;
}
