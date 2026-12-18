import { NextRequest, NextResponse } from "next/server";
import { verifyToken, isAdminRole } from "@/lib/auth";
import { getValidDriveToken } from "@/lib/google-drive";

export const dynamic = "force-dynamic";

// Every exit path below answers with JSON — never an HTML redirect page.
// The edge proxy allowlists this route so unauthenticated calls reach the
// handler and receive a proper 401 JSON instead of a 307 to /sign-in
// (a redirect made the admin form's response.json() throw
// "JSON.parse: unexpected character at line 1 column 1 of the JSON data").

function unauthorized() {
  return NextResponse.json(
    {
      valid: false,
      message: "Sesi anda telah tamat. Sila log masuk semula.",
      errorCode: "UNAUTHORIZED",
      error: "Unauthorized",
    },
    { status: 401 }
  );
}

function forbidden() {
  return NextResponse.json(
    {
      valid: false,
      message: "Akses ditolak.",
      errorCode: "FORBIDDEN",
      error: "Forbidden",
    },
    { status: 403 }
  );
}

// POST - Validate Google Drive link
export async function POST(request: NextRequest) {
  try {
    // Verify admin auth
    const token = request.cookies.get("admin-token")?.value;
    if (!token) return unauthorized();

    const gdriveSession = await verifyToken(token);
    if (!gdriveSession || !isAdminRole(gdriveSession.role)) return forbidden();

    let body: { link?: unknown; fileId?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        {
          valid: false,
          message: "Data permintaan tidak sah.",
          errorCode: "INVALID_JSON",
          error: "Data permintaan tidak sah",
        },
        { status: 400 }
      );
    }

    const link = typeof body.link === "string" ? body.link.trim() : "";
    const fileId = typeof body.fileId === "string" ? body.fileId.trim() : "";

    if (!link || !fileId) {
      return NextResponse.json({
        valid: false,
        message: "Maklumat tidak lengkap.",
        errorCode: "MISSING_FIELDS",
        error: "Maklumat tidak lengkap",
      });
    }

    // Validate Google Drive URL format
    const googleDrivePatterns = [
      /drive\.google\.com\/file\/d\/[a-zA-Z0-9_-]+/,
      /drive\.google\.com\/open\?id=[a-zA-Z0-9_-]+/,
      /drive\.google\.com\/uc\?id=[a-zA-Z0-9_-]+/,
    ];

    const isValidFormat = googleDrivePatterns.some((pattern) => pattern.test(link));

    if (!isValidFormat) {
      return NextResponse.json({
        valid: false,
        message: "Google Drive link tidak sah.",
        errorCode: "INVALID_DRIVE_LINK",
        error: "Google Drive link tidak sah",
      });
    }

    // Real accessibility check using the CONNECTED Drive account.
    // The previous implementation called files.get with no credentials at
    // all: Google answered 403 "Method doesn't allow unregistered callers"
    // for EVERY file id (shared or bogus), so the old 403 branch reported
    // every link as valid and nothing was ever actually verified.
    try {
      const tokenResult = await getValidDriveToken();

      if (!tokenResult) {
        // Drive not connected — be honest instead of guessing.
        return NextResponse.json({
          valid: true,
          fileId,
          message:
            "✓ Format link sah. Sambungan Google Drive belum aktif — semakan akses automatik tidak tersedia.",
        });
      }

      const checkUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
        fileId
      )}?fields=id,name,mimeType,size`;
      const response = await fetch(checkUrl, {
        headers: { Authorization: `Bearer ${tokenResult.accessToken}` },
      });

      if (response.ok) {
        const data = await response.json().catch(() => null);
        return NextResponse.json({
          valid: true,
          fileId: data?.id || fileId,
          fileName: data?.name,
          mimeType: data?.mimeType,
          fileSize: data?.size,
          message: `✓ Video ditemui: ${data?.name || "File detected"}`,
        });
      }

      if (response.status === 404) {
        // Google returns 404 both for missing files and for files the
        // connected account cannot see.
        return NextResponse.json({
          valid: false,
          fileId,
          message:
            "Video tidak ditemui atau tidak boleh diakses. Pastikan link betul dan tetapkan sharing kepada 'Anyone with the link'.",
          errorCode: "DRIVE_FILE_NOT_FOUND",
        });
      }

      if (response.status === 401 || response.status === 403) {
        return NextResponse.json({
          valid: false,
          fileId,
          message:
            "⚠ Video tidak boleh diakses oleh akaun Google yang disambungkan. Tetapkan Google Drive sharing kepada 'Anyone with the link'.",
          errorCode: "DRIVE_FILE_FORBIDDEN",
        });
      }

      // Other Google failures (5xx, quota): never claim the video is missing.
      return NextResponse.json({
        valid: true,
        fileId,
        message:
          "✓ Format link sah. Semakan akses automatik tidak dapat dibuat — sila pastikan video ditetapkan sebagai 'Anyone with the link'.",
      });
    } catch {
      // Network/Drive errors must not be reported as an inaccessible video.
      return NextResponse.json({
        valid: true,
        fileId,
        message: "✓ Format link sah. Pastikan video ditetapkan sebagai 'Anyone with the link'.",
      });
    }
  } catch (error) {
    console.error("[GOOGLE-DRIVE-VALIDATE] Error:", error);
    return NextResponse.json(
      {
        valid: false,
        message: "Gagal menyemak video.",
        errorCode: "DRIVE_VALIDATE_FAILED",
        error: "Gagal menyemak video",
      },
      { status: 500 }
    );
  }
}
