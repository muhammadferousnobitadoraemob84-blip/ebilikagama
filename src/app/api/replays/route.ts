import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ensureDatabase, isDatabaseDown } from "@/lib/db-init";
import { replayThumbUrl } from "@/lib/image-url";
import { getThumbnailMeta } from "@/lib/thumb-meta";
import { isDbUnavailableError, serviceUnavailable } from "@/lib/api-errors";
import { getAdminSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

// GET - List replays
export async function GET(request: NextRequest) {
  try {
    if (isDatabaseDown()) return serviceUnavailable({ error: "Gagal memuatkan rakaman" });
    await ensureDatabase();

    const { searchParams } = new URL(request.url);
    const all = searchParams.get("all") === "true";

    let replays;
    if (all) {
      // Admin view - get all replays. The base64 thumbnail column is NOT
      // selected — transferring blobs on every list request exhausted the
      // Neon transfer quota. Thumbnails are classified with a cheap query.
      replays = await prisma.replay.findMany({
        orderBy: { date: "desc" },
        select: {
          id: true,
          title: true,
          description: true,
          videoUrl: true,
          googleDriveId: true,
          googleDriveUrl: true,
          duration: true,
          fileSize: true,
          date: true,
          published: true,
          createdAt: true,
          updatedAt: true,
        },
      });
    } else {
      // Public view - get only published replays (same no-blob selection).
      replays = await prisma.replay.findMany({
        where: { published: true },
        orderBy: { date: "desc" },
        select: {
          id: true,
          title: true,
          description: true,
          videoUrl: true,
          googleDriveId: true,
          googleDriveUrl: true,
          duration: true,
          fileSize: true,
          date: true,
          published: true,
          createdAt: true,
          updatedAt: true,
        },
      });
    }

    // Classify thumbnails without reading blob bytes (data URI vs external
    // URL vs none).
    const meta = await getThumbnailMeta("Replay", Prisma.sql`true`);

    // Rewrite base64 thumbnails to lightweight, epoch-versioned image URLs.
    // The epoch (VERCEL_DEPLOYMENT_ID) changes every deploy, so caches that
    // stored a broken response for a previous URL can never be replayed.
    const optimized = replays.map((r) => {
      const m = meta.get(r.id);
      return {
        ...r,
        thumbnail:
          m?.kind === "data"
            ? replayThumbUrl(r.id, r.updatedAt)
            : m?.kind === "url"
              ? m.url
              : null,
      };
    });

    return NextResponse.json(optimized);
  } catch (error) {
    console.error("[REPLAYS] Error:", error);
    if (isDbUnavailableError(error)) {
      return serviceUnavailable({ error: "Gagal memuatkan rakaman" });
    }
    return NextResponse.json(
      { error: "Gagal memuatkan rakaman" },
      { status: 500 }
    );
  }
}

// POST - Create replay (admin only). Always answers with JSON.
export async function POST(request: NextRequest) {
  try {
    // Admin session required. The edge proxy allowlists /api/replays so the
    // public GET works, which also let unauthenticated POSTs reach this
    // handler — the mutation must check the session itself.
    const session = await getAdminSession();
    if (!session) {
      return NextResponse.json(
        {
          success: false,
          message: "Akses ditolak. Sila log masuk semula.",
          errorCode: "UNAUTHORIZED",
          error: "Unauthorized",
        },
        { status: 401 }
      );
    }

    await ensureDatabase();

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      // Malformed JSON used to fall through to a generic 500.
      return NextResponse.json(
        {
          success: false,
          message: "Data permintaan tidak sah.",
          errorCode: "INVALID_JSON",
          error: "Data permintaan tidak sah",
        },
        { status: 400 }
      );
    }

    const { title, description, date, googleDriveId, googleDriveUrl, thumbnail, published } = body;

    if (
      typeof title !== "string" || !title.trim() ||
      typeof googleDriveId !== "string" || !googleDriveId.trim()
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Tajuk dan Google Drive ID diperlukan",
          errorCode: "VALIDATION_ERROR",
          error: "Tajuk dan Google Drive ID diperlukan",
        },
        { status: 400 }
      );
    }

    // The thumbnail travels base64-encoded inside this JSON body and Vercel
    // rejects request bodies over 4.5 MB with a plain-text 413 (which the
    // form used to feed to JSON.parse). Reject oversized images here with a
    // JSON error instead. 4.5M chars ≈ 3.3 MB of raw image.
    if (typeof thumbnail === "string" && thumbnail.length > 4_500_000) {
      return NextResponse.json(
        {
          success: false,
          message: "Thumbnail terlalu besar. Saiz maksimum ialah 3 MB.",
          errorCode: "THUMBNAIL_TOO_LARGE",
          error: "Thumbnail terlalu besar",
        },
        { status: 413 }
      );
    }

    // Retry guard: a retried create request must not duplicate a record.
    const replayDate =
      typeof date === "string" && date ? date : new Date().toISOString().split("T")[0];
    const duplicate = await prisma.replay.findFirst({
      where: { googleDriveId: googleDriveId.trim(), date: replayDate },
      select: { id: true },
    });
    if (duplicate) {
      return NextResponse.json(
        {
          success: false,
          message: "Rakaman dengan video dan tarikh yang sama sudah wujud.",
          errorCode: "DUPLICATE_REPLAY",
          error: "Rakaman sudah wujud",
        },
        { status: 409 }
      );
    }

    const replay = await prisma.replay.create({
      data: {
        title: title.trim(),
        description:
          typeof description === "string" && description.trim() ? description.trim() : null,
        date: replayDate,
        googleDriveId: googleDriveId.trim(),
        googleDriveUrl: typeof googleDriveUrl === "string" ? googleDriveUrl : null,
        videoUrl: `https://drive.google.com/file/d/${googleDriveId.trim()}/preview`,
        thumbnail: typeof thumbnail === "string" && thumbnail ? thumbnail : null,
        published: published === true,
      },
    });

    return NextResponse.json(
      {
        success: true,
        message: "Live Replay created successfully",
        data: replay,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("[REPLAYS] Create error:", error);
    if (isDbUnavailableError(error)) {
      return serviceUnavailable({
        success: false,
        message: "Gagal mencipta rakaman",
        errorCode: "DATABASE_UNAVAILABLE",
        error: "Gagal mencipta rakaman",
      });
    }
    return NextResponse.json(
      {
        success: false,
        message: "Gagal mencipta rakaman",
        errorCode: "LIVE_REPLAY_CREATE_FAILED",
        error: "Gagal mencipta rakaman",
      },
      { status: 500 }
    );
  }
}
