import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ensureDatabase } from "@/lib/db-init";
import { getAdminSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Consistent JSON error shape for every mutation on this route. */
function mutationError(
  status: number,
  message: string,
  errorCode: string
) {
  return NextResponse.json(
    { success: false, message, errorCode, error: message },
    { status }
  );
}

// GET - Get single replay
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await ensureDatabase();
    const { id } = await params;

    const replay = await prisma.replay.findUnique({
      where: { id },
    });

    if (!replay) {
      return NextResponse.json(
        { error: "Rakaman tidak ditemui" },
        { status: 404 }
      );
    }

    return NextResponse.json(replay);
  } catch (error) {
    console.error("[REPLAY] Error:", error);
    return NextResponse.json(
      { error: "Gagal memuatkan rakaman" },
      { status: 500 }
    );
  }
}

// PUT - Update replay (admin only). Always answers with JSON.
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getAdminSession();
    if (!session) {
      return mutationError(401, "Akses ditolak. Sila log masuk semula.", "UNAUTHORIZED");
    }

    await ensureDatabase();
    const { id } = await params;

    let body: Record<string, unknown>;
    try {
      body = await request.json();
    } catch {
      return mutationError(400, "Data permintaan tidak sah.", "INVALID_JSON");
    }
    const { title, description, date, googleDriveId, googleDriveUrl, thumbnail, published } = body;

    // The thumbnail rides base64-encoded inside this JSON body; Vercel caps
    // request bodies at 4.5 MB and answers oversized ones with a plain-text
    // 413 that JSON.parse cannot read. Reject here with JSON instead.
    if (typeof thumbnail === "string" && thumbnail.length > 4_500_000) {
      return mutationError(413, "Thumbnail terlalu besar. Saiz maksimum ialah 3 MB.", "THUMBNAIL_TOO_LARGE");
    }

    // Guard against data loss: the admin form prefills the thumbnail field
    // with the API's rewritten URL (/api/images/replay/{id}?v=...). Saving
    // without re-uploading used to overwrite the stored base64 image with
    // that URL string, corrupting the record. A same-record images URL is
    // never real thumbnail data — ignore it (undefined = don't touch).
    const isSelfReferenceUrl =
      typeof thumbnail === "string" &&
      thumbnail.startsWith(`/api/images/replay/${id}`);
    const thumbnailUpdate = isSelfReferenceUrl ? undefined : thumbnail;

    const replay = await prisma.replay.findUnique({
      where: { id },
    });

    if (!replay) {
      return mutationError(404, "Rakaman tidak ditemui", "NOT_FOUND");
    }

    // Only apply fields of the expected type — an unexpected JSON value
    // must produce a readable 400-class outcome, never a Prisma 500.
    const data: Prisma.ReplayUpdateInput = {};
    if (typeof title === "string") data.title = title;
    if (description === null || typeof description === "string") {
      data.description = description;
    }
    if (typeof date === "string") data.date = date;
    if (typeof googleDriveId === "string") {
      data.googleDriveId = googleDriveId;
      data.videoUrl = `https://drive.google.com/file/d/${googleDriveId}/preview`;
    }
    if (typeof googleDriveUrl === "string") data.googleDriveUrl = googleDriveUrl;
    if (thumbnailUpdate === null || typeof thumbnailUpdate === "string") {
      data.thumbnail = thumbnailUpdate;
    }
    if (typeof published === "boolean") data.published = published;

    const updated = await prisma.replay.update({
      where: { id },
      data,
    });

    return NextResponse.json({
      success: true,
      message: "Live Replay updated successfully",
      data: updated,
    });
  } catch (error) {
    console.error("[REPLAY] Update error:", error);
    return mutationError(500, "Gagal mengemas kini rakaman", "LIVE_REPLAY_UPDATE_FAILED");
  }
}

// DELETE - Delete replay (admin only). Always answers with JSON.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getAdminSession();
    if (!session) {
      return mutationError(401, "Akses ditolak. Sila log masuk semula.", "UNAUTHORIZED");
    }

    await ensureDatabase();
    const { id } = await params;

    const replay = await prisma.replay.findUnique({
      where: { id },
    });

    if (!replay) {
      return mutationError(404, "Rakaman tidak ditemui", "NOT_FOUND");
    }

    // Delete from database (do NOT delete from Google Drive)
    await prisma.replay.delete({
      where: { id },
    });

    return NextResponse.json({ success: true, message: "Rakaman berjaya dipadam" });
  } catch (error) {
    console.error("[REPLAY] Delete error:", error);
    return mutationError(500, "Gagal memadam rakaman", "LIVE_REPLAY_DELETE_FAILED");
  }
}
