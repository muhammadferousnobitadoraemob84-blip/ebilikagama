"use client";

import { useState, useEffect } from "react";
import Link from "next/link";

interface Replay {
  id: string;
  title: string;
  description: string | null;
  videoUrl: string | null;
  googleDriveId: string | null;
  googleDriveUrl: string | null;
  thumbnail: string | null;
  duration: number | null;
  fileSize: bigint | null;
  date: string;
  published: boolean;
  createdAt: string;
}

// ── Safe API response reader ─────────────────────────────────────────
// The server can answer with non-JSON bodies: HTML from an auth redirect
// (/sign-in), Vercel's plain-text 413 when the payload exceeds 4.5 MB, or
// a proxy error page. Calling response.json() on those threw
// "JSON.parse: unexpected character at line 1 column 1 of the JSON data"
// and surfaced the raw parser error inside the modal. Read the body as
// text first, only parse when Content-Type says JSON, and map every
// failure to a readable message.
type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; message: string };

function readableStatusError(status: number, fallback: string): string {
  if (status === 401 || status === 403) return "Akses ditolak. Sila log masuk semula.";
  if (status === 404) return "Rakaman tidak ditemui.";
  if (status === 409) return "Rakaman ini sudah wujud.";
  if (status === 413) return "Data terlalu besar untuk dihantar. Saiz thumbnail maksimum ialah 3 MB.";
  if (status >= 500) return "Ralat pelayan dalaman. Sila cuba lagi.";
  return fallback;
}

async function readApiResponse<T>(res: Response, fallback: string): Promise<ApiResult<T>> {
  // A fetch that followed a redirect into the sign-in page means the session ended.
  if (res.url && res.url.includes("/sign-in")) {
    return { ok: false, status: res.status, message: "Sesi anda telah tamat. Sila log masuk semula." };
  }

  const contentType = res.headers.get("content-type") || "";
  let data: T | null = null;

  if (contentType.includes("application/json")) {
    try {
      data = (await res.json()) as T;
    } catch {
      data = null;
    }
  } else {
    // HTML / plain text — consume the body but never JSON.parse it.
    try {
      await res.text();
    } catch {
      // Ignore an unreadable body; status handling below still applies.
    }
  }

  if (res.ok && data !== null) {
    return { ok: true, status: res.status, data };
  }

  const body = data as { message?: unknown; error?: unknown } | null;
  const serverMessage =
    typeof body?.message === "string" && body.message.trim()
      ? body.message
      : typeof body?.error === "string" && body.error.trim()
        ? body.error
        : "";

  if (res.status === 401 || res.status === 403) {
    return { ok: false, status: res.status, message: "Akses ditolak. Sila log masuk semula." };
  }
  if (res.ok) {
    // 2xx but not usable JSON (e.g. an HTML page after a redirect).
    return {
      ok: false,
      status: res.status,
      message: "Server mengembalikan respons yang tidak dijangka. Sila cuba lagi.",
    };
  }
  return {
    ok: false,
    status: res.status,
    message: serverMessage || readableStatusError(res.status, fallback),
  };
}

export default function AdminReplaysPage() {
  const [replays, setReplays] = useState<Replay[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [editingReplay, setEditingReplay] = useState<Replay | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Form state
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
  const [googleDriveLink, setGoogleDriveLink] = useState("");
  const [thumbnailFile, setThumbnailFile] = useState<File | null>(null);
  const [thumbnailPreview, setThumbnailPreview] = useState<string | null>(null);
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);

  // Validation state
  const [validating, setValidating] = useState(false);
  const [validationResult, setValidationResult] = useState<{
    valid: boolean;
    fileId?: string;
    message: string;
  } | null>(null);

  useEffect(() => {
    fetchReplays();
  }, []);

  const fetchReplays = async () => {
    try {
      const res = await fetch("/api/replays?all=true");
      const parsed = await readApiResponse<Replay[]>(res, "Gagal memuatkan senarai rakaman.");
      if (parsed.ok) {
        setReplays(parsed.data);
      } else if (parsed.status === 401 || parsed.status === 403) {
        setError(parsed.message);
      }
    } catch {
      // Ignore transient list errors; the page still renders.
    } finally {
      setLoading(false);
    }
  };

  // Extract Google Drive file ID from URL
  const extractGoogleDriveFileId = (url: string): string | null => {
    // Format: https://drive.google.com/file/d/FILE_ID/view
    const match1 = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    if (match1) return match1[1];

    // Format: https://drive.google.com/open?id=FILE_ID
    const match2 = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
    if (match2) return match2[1];

    // Format: https://drive.google.com/uc?id=FILE_ID
    const match3 = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
    if (match3) return match3[1];

    return null;
  };

  // Validate Google Drive link
  const handleValidateLink = async () => {
    if (!googleDriveLink.trim()) {
      setValidationResult({
        valid: false,
        message: "Sila masukkan Google Drive link.",
      });
      return;
    }

    const fileId = extractGoogleDriveFileId(googleDriveLink);

    if (!fileId) {
      setValidationResult({
        valid: false,
        message: "Google Drive link tidak sah. Format yang betul: https://drive.google.com/file/d/FILE_ID/view",
      });
      return;
    }

    setValidating(true);
    setValidationResult(null);

    try {
      const res = await fetch("/api/google-drive/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ link: googleDriveLink, fileId }),
      });

      const parsed = await readApiResponse<{ valid?: boolean; message?: string }>(
        res,
        "Gagal menyemak video. Sila cuba lagi."
      );

      if (!parsed.ok) {
        // Session/permission/server problem: show it readably and keep the link.
        setValidationResult({ valid: false, fileId, message: parsed.message });
        return;
      }

      setValidationResult({
        valid: parsed.data.valid === true,
        fileId,
        message:
          parsed.data.message ||
          (parsed.data.valid ? "✓ Video sah." : "Video tidak sah. Sila semak link."),
      });
    } catch {
      setValidationResult({
        valid: false,
        fileId,
        message: "Gagal menyemak video. Sila cuba lagi.",
      });
    } finally {
      setValidating(false);
    }
  };

  // Handle thumbnail change
  const handleThumbnailChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Vercel caps request bodies at 4.5 MB. The image travels base64-encoded
    // inside the replay JSON (base64 adds ~33%), so a 5 MB file could never be
    // saved: the edge answered 413 in plain text and the form surfaced the raw
    // JSON parser error. 3 MB raw ≈ 4 MB base64 stays safely under the cap.
    const maxSize = 3 * 1024 * 1024;
    if (file.size > maxSize) {
      setError("Gambar terlalu besar. Saiz maksimum ialah 3 MB.");
      return;
    }

    setThumbnailFile(file);
    const reader = new FileReader();
    reader.onload = (e) => {
      setThumbnailPreview(e.target?.result as string);
    };
    reader.readAsDataURL(file);
  };

  // Upload thumbnail. Throws a readable error on failure so a selected
  // thumbnail can never be silently dropped from the saved replay.
  const uploadThumbnail = async (): Promise<string | null> => {
    if (!thumbnailFile) return thumbnailUrl;

    const formData = new FormData();
    formData.append("thumbnail", thumbnailFile);

    const res = await fetch("/api/upload/thumbnail", {
      method: "POST",
      body: formData,
    });

    const parsed = await readApiResponse<{ thumbnailUrl?: string }>(
      res,
      "Gagal memuat naik thumbnail. Sila cuba lagi."
    );

    if (!parsed.ok) throw new Error(parsed.message);
    if (!parsed.data.thumbnailUrl) {
      throw new Error("Gagal memuat naik thumbnail. Sila cuba lagi.");
    }

    return parsed.data.thumbnailUrl;
  };

  // Save replay
  const handleSave = async (publish: boolean) => {
    if (!title.trim()) {
      setError("Sila masukkan tajuk.");
      return;
    }

    if (!googleDriveLink.trim()) {
      setError("Sila masukkan Google Drive link.");
      return;
    }

    const fileId = extractGoogleDriveFileId(googleDriveLink);
    if (!fileId) {
      setError("Google Drive link tidak sah.");
      return;
    }

    setSaving(true);
    setError("");
    setSuccess("");

    try {
      // Upload thumbnail if exists
      let finalThumbnailUrl = thumbnailUrl;
      if (thumbnailFile) {
        finalThumbnailUrl = await uploadThumbnail();
      }

      // Create or update replay
      const replayData: Record<string, unknown> = {
        title: title.trim(),
        description: description.trim() || null,
        date,
        googleDriveId: fileId,
        googleDriveUrl: googleDriveLink,
        published: publish,
      };

      // Only send a thumbnail when there is genuinely NEW image data. The
      // edit form prefills thumbnailUrl with the display URL
      // (/api/images/replay/{id}) — sending that back would overwrite the
      // stored base64 image with a URL string. Omitting `thumbnail` leaves
      // the existing image untouched.
      if (thumbnailFile && finalThumbnailUrl) {
        replayData.thumbnail = finalThumbnailUrl;
      } else if (!editingReplay && finalThumbnailUrl) {
        replayData.thumbnail = finalThumbnailUrl;
      }

      let res;
      if (editingReplay) {
        res = await fetch(`/api/replays/${editingReplay.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(replayData),
        });
      } else {
        res = await fetch("/api/replays", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(replayData),
        });
      }

      // Never response.json() blindly: a Vercel 413 arrives as plain text and
      // a session redirect arrives as HTML — both used to surface the raw
      // "JSON.parse: unexpected character" error inside this modal.
      const parsed = await readApiResponse<{ message?: string; error?: string }>(
        res,
        "Gagal menyimpan rakaman"
      );
      if (!parsed.ok) {
        // Keep every entered field; only the readable message is shown.
        throw new Error(parsed.message);
      }

      // Reset form
      resetForm();
      setShowAdd(false);
      setEditingReplay(null);
      setSuccess(editingReplay ? "Rakaman berjaya dikemas kini!" : "Rakaman berjaya ditambah!");

      // Refresh list
      fetchReplays();
    } catch (err: any) {
      setError(err?.message || "Gagal menyimpan rakaman.");
    } finally {
      setSaving(false);
    }
  };

  // Reset form
  const resetForm = () => {
    setTitle("");
    setDescription("");
    setDate(new Date().toISOString().split("T")[0]);
    setGoogleDriveLink("");
    setThumbnailFile(null);
    setThumbnailPreview(null);
    setThumbnailUrl(null);
    setValidationResult(null);
    setError("");
    setSuccess("");
  };

  // Edit replay
  const handleEdit = (replay: Replay) => {
    setEditingReplay(replay);
    setTitle(replay.title);
    setDescription(replay.description || "");
    setDate(replay.date);
    setGoogleDriveLink(replay.googleDriveUrl || "");
    setThumbnailPreview(replay.thumbnail);
    setThumbnailUrl(replay.thumbnail);
    setValidationResult({
      valid: true,
      fileId: replay.googleDriveId || undefined,
      message: "Video sedia ada.",
    });
    setShowAdd(true);
  };

  // Delete replay
  const handleDelete = async (id: string) => {
    if (!confirm("Padam rakaman ini? Tindakan ini tidak boleh dibatalkan.")) {
      return;
    }

    try {
      const res = await fetch(`/api/replays/${id}`, {
        method: "DELETE",
      });

      if (res.ok) {
        fetchReplays();
        setSuccess("Rakaman berjaya dipadam.");
      } else {
        const parsed = await readApiResponse(res, "Gagal memadam rakaman.");
        setError(parsed.ok ? "Gagal memadam rakaman." : parsed.message);
      }
    } catch {
      // Ignore error
    }
  };

  // ── Thumbnail repair scan (admin-only diagnostic) ────────────────────
  interface ThumbStatus {
    id: string;
    title: string;
    status: "healthy" | "missing" | "corrupt";
    chars: number;
    displayUrl: string | null;
  }
  const [thumbScan, setThumbScan] = useState<null | {
    running: boolean;
    error?: string;
    result?: { total: number; healthy: number; missing: number; corrupt: number; items: ThumbStatus[] };
  }>(null);

  const runThumbScan = async () => {
    setThumbScan({ running: true });
    try {
      const res = await fetch("/api/replays/thumbnails/status");
      if (!res.ok) throw new Error("Scan failed");
      const result = await res.json();
      setThumbScan({ running: false, result });
    } catch {
      setThumbScan({ running: false, error: "Gagal mengimbas thumbnail." });
    }
  };

  // Toggle publish
  const handleTogglePublish = async (id: string, published: boolean) => {
    try {
      const res = await fetch(`/api/replays/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ published: !published }),
      });

      if (res.ok) {
        fetchReplays();
      } else {
        const parsed = await readApiResponse(res, "Gagal mengemas kini status rakaman.");
        setError(parsed.ok ? "Gagal mengemas kini status rakaman." : parsed.message);
      }
    } catch {
      // Ignore error
    }
  };

  return (
    <div className="min-h-screen bg-gray-950 text-white p-6">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-2xl font-bold mb-2">Live Replay</h1>
            <p className="text-gray-400">Urus rakaman siaran langsung</p>
          </div>
          <button
            onClick={() => {
              resetForm();
              setEditingReplay(null);
              setShowAdd(true);
            }}
            className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg font-medium flex items-center gap-2"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            Tambah Live Replay
          </button>
        </div>

        {/* Thumbnail repair / scan */}
        <div className="bg-gray-900 border border-white/10 rounded-xl p-4 mb-6">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div>
              <h2 className="font-semibold text-sm">Kesihatan Thumbnail</h2>
              <p className="text-gray-400 text-xs mt-0.5">
                Imbas semua rakaman untuk thumbnail rosak/tiada.
              </p>
            </div>
            <button
              onClick={runThumbScan}
              disabled={thumbScan?.running}
              className="bg-white/10 hover:bg-white/20 disabled:opacity-50 text-white px-3 py-2 rounded-lg text-sm font-medium"
            >
              {thumbScan?.running ? "Mengimbas…" : "Imbas Thumbnail"}
            </button>
          </div>
          {thumbScan?.error && (
            <p className="text-red-400 text-sm mt-3">{thumbScan.error}</p>
          )}
          {thumbScan?.result && (
            <div className="mt-4">
              <p className="text-sm mb-2">
                Jumlah: <b>{thumbScan.result.total}</b> · Baik: <b className="text-green-400">{thumbScan.result.healthy}</b> · Tiada: <b className="text-yellow-400">{thumbScan.result.missing}</b> · Rosak: <b className="text-red-400">{thumbScan.result.corrupt}</b>
              </p>
              {thumbScan.result.missing + thumbScan.result.corrupt > 0 && (
                <ul className="text-xs text-gray-300 space-y-1 mt-2">
                  {thumbScan.result.items.filter((i) => i.status !== "healthy").map((i) => (
                    <li key={i.id}>
                      <span className={i.status === "corrupt" ? "text-red-400" : "text-yellow-400"}>
                        {i.status === "corrupt" ? "✕ Rosak" : "✕ Tiada"}
                      </span>{" "}
                      {i.title}
                    </li>
                  ))}
                </ul>
              )}
              {thumbScan.result.missing + thumbScan.result.corrupt === 0 && (
                <p className="text-green-400 text-xs mt-1">Semua thumbnail tersimpan dengan baik.</p>
              )}
            </div>
          )}
        </div>

        {/* Success/Error Messages */}
        {success && (
          <div className="bg-green-500/20 border border-green-500 text-green-400 px-4 py-3 rounded-lg mb-4">
            {success}
          </div>
        )}

        {error && (
          <div className="bg-red-500/20 border border-red-500 text-red-400 px-4 py-3 rounded-lg mb-4">
            {error}
          </div>
        )}

        {/* Add/Edit Modal */}
        {showAdd && (
          <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
            <div className="bg-gray-900 rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6">
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-xl font-bold">
                  {editingReplay ? "Edit Live Replay" : "Tambah Live Replay"}
                </h2>
                <button
                  onClick={() => {
                    setShowAdd(false);
                    setEditingReplay(null);
                    resetForm();
                  }}
                  className="text-gray-400 hover:text-white"
                  disabled={saving}
                >
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              {error && (
                <div className="bg-red-500/20 border border-red-500 text-red-400 px-4 py-3 rounded-lg mb-4">
                  {error}
                </div>
              )}

              <div className="space-y-4">
                {/* Title */}
                <div>
                  <label className="block text-sm font-medium mb-2">Tajuk *</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-2 focus:outline-none focus:border-red-500"
                    placeholder="Ceramah Perdana 2026"
                    disabled={saving}
                  />
                </div>

                {/* Description */}
                <div>
                  <label className="block text-sm font-medium mb-2">Penerangan</label>
                  <textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-2 focus:outline-none focus:border-red-500 h-24 resize-none"
                    placeholder="Penerangan ringkas tentang siaran..."
                    disabled={saving}
                  />
                </div>

                {/* Date */}
                <div>
                  <label className="block text-sm font-medium mb-2">Tarikh Siaran *</label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-2 focus:outline-none focus:border-red-500"
                    disabled={saving}
                  />
                </div>

                {/* Google Drive Link */}
                <div>
                  <label className="block text-sm font-medium mb-2">Google Drive Video Link *</label>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={googleDriveLink}
                      onChange={(e) => {
                        setGoogleDriveLink(e.target.value);
                        setValidationResult(null);
                      }}
                      className="flex-1 bg-gray-800 border border-gray-700 rounded-lg px-4 py-2 focus:outline-none focus:border-red-500"
                      placeholder="https://drive.google.com/file/d/FILE_ID/view"
                      disabled={saving}
                    />
                    <button
                      onClick={handleValidateLink}
                      disabled={saving || validating || !googleDriveLink.trim()}
                      className="bg-blue-600 hover:bg-blue-700 disabled:bg-gray-700 disabled:cursor-not-allowed text-white px-4 py-2 rounded-lg font-medium text-sm whitespace-nowrap"
                    >
                      {validating ? "Menyemak..." : "Semak Video"}
                    </button>
                  </div>
                  <p className="text-xs text-gray-500 mt-1">
                    Paste Google Drive sharing link di sini. Pastikan video ditetapkan sebagai &quot;Anyone with the link&quot;.
                  </p>

                  {/* Validation Result */}
                  {validationResult && (
                    <div className={`mt-2 px-3 py-2 rounded-lg text-sm ${
                      validationResult.valid
                        ? "bg-green-500/20 border border-green-500 text-green-400"
                        : "bg-red-500/20 border border-red-500 text-red-400"
                    }`}>
                      {validationResult.valid ? "✓" : "✕"} {validationResult.message}
                    </div>
                  )}
                </div>

                {/* Thumbnail */}
                <div>
                  <label className="block text-sm font-medium mb-2">Thumbnail (pilihan)</label>
                  <p className="text-xs text-gray-500 mb-2">
                    Format: JPG, PNG atau WebP. Saiz maksimum 3 MB.
                  </p>
                  <div className="border-2 border-dashed border-gray-700 rounded-lg p-4 text-center hover:border-red-500 transition-colors">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleThumbnailChange}
                      className="hidden"
                      id="thumbnail-upload"
                      disabled={saving}
                    />
                    <label htmlFor="thumbnail-upload" className={`cursor-pointer ${saving ? "pointer-events-none opacity-50" : ""}`}>
                      {thumbnailPreview ? (
                        <img src={thumbnailPreview} alt="Thumbnail" className="max-h-32 mx-auto rounded-lg" />
                      ) : (
                        <div>
                          <svg className="w-8 h-8 text-gray-500 mx-auto mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                          </svg>
                          <p className="text-gray-400 text-sm">Pilih thumbnail</p>
                        </div>
                      )}
                    </label>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex gap-3 pt-4">
                  <button
                    onClick={() => handleSave(true)}
                    disabled={saving || !title.trim() || !googleDriveLink.trim()}
                    className="flex-1 bg-green-600 hover:bg-green-700 disabled:bg-gray-700 disabled:cursor-not-allowed text-white py-3 rounded-lg font-medium transition-colors"
                  >
                    {saving ? "Menyimpan..." : "Save & Publish"}
                  </button>
                  <button
                    onClick={() => handleSave(false)}
                    disabled={saving || !title.trim() || !googleDriveLink.trim()}
                    className="flex-1 bg-gray-600 hover:bg-gray-700 disabled:bg-gray-700 disabled:cursor-not-allowed text-white py-3 rounded-lg font-medium transition-colors"
                  >
                    {saving ? "Menyimpan..." : "Save as Draft"}
                  </button>
                  <button
                    onClick={() => {
                      setShowAdd(false);
                      setEditingReplay(null);
                      resetForm();
                    }}
                    disabled={saving}
                    className="px-6 py-3 bg-gray-700 hover:bg-gray-600 rounded-lg font-medium transition-colors"
                  >
                    Batal
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Replays List */}
        {loading ? (
          <div className="flex justify-center py-12">
            <div className="w-8 h-8 border-2 border-red-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : replays.length === 0 ? (
          <div className="text-center py-12 bg-gray-900 rounded-xl">
            <svg className="w-16 h-16 text-gray-600 mx-auto mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <p className="text-gray-400">Tiada rakaman lagi. Klik &quot;Tambah Live Replay&quot; untuk memulakan.</p>
          </div>
        ) : (
          <div className="bg-gray-900 rounded-xl overflow-hidden">
            <table className="w-full">
              <thead className="bg-gray-800">
                <tr>
                  <th className="text-left px-6 py-4 text-sm font-medium text-gray-400">Video</th>
                  <th className="text-left px-6 py-4 text-sm font-medium text-gray-400">Tarikh</th>
                  <th className="text-left px-6 py-4 text-sm font-medium text-gray-400">Status</th>
                  <th className="text-right px-6 py-4 text-sm font-medium text-gray-400">Tindakan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800">
                {replays.map((replay) => (
                  <tr key={replay.id} className="hover:bg-gray-800/50">
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-4">
                        {replay.thumbnail ? (
                          <img
                            src={replay.thumbnail}
                            alt=""
                            className="w-20 h-12 object-cover rounded"
                            onError={(e) => {
                              // Transient failure: retry once with a cache-buster.
                              const img = e.currentTarget;
                              if (!img.dataset.retried) {
                                img.dataset.retried = "1";
                                img.src = `${img.src}${img.src.includes("?") ? "&" : "?"}r=${Date.now()}`;
                              }
                            }}
                          />
                        ) : (
                          <div className="w-20 h-12 bg-gray-800 rounded flex items-center justify-center">
                            <svg className="w-6 h-6 text-gray-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                            </svg>
                          </div>
                        )}
                        <div>
                          <p className="font-medium">{replay.title}</p>
                          {replay.description && (
                            <p className="text-gray-400 text-sm truncate max-w-xs">{replay.description}</p>
                          )}
                          {replay.googleDriveUrl && (
                            <p className="text-gray-500 text-xs truncate max-w-xs mt-1">
                              🔗 {replay.googleDriveUrl}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-gray-400">{replay.date}</td>
                    <td className="px-6 py-4">
                      <span className={`px-2 py-1 rounded text-xs font-medium ${replay.published ? "bg-green-500/20 text-green-400" : "bg-yellow-500/20 text-yellow-400"}`}>
                        {replay.published ? "Published" : "Draft"}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={() => handleTogglePublish(replay.id, replay.published)}
                          className="px-3 py-1 text-sm rounded hover:bg-gray-700 transition-colors"
                        >
                          {replay.published ? "Unpublish" : "Publish"}
                        </button>
                        <button
                          onClick={() => handleEdit(replay)}
                          className="px-3 py-1 text-sm rounded hover:bg-gray-700 transition-colors"
                        >
                          Edit
                        </button>
                        <Link
                          href={`/replay/${replay.id}`}
                          className="px-3 py-1 text-sm rounded hover:bg-gray-700 transition-colors"
                          target="_blank"
                        >
                          Lihat
                        </Link>
                        <button
                          onClick={() => handleDelete(replay.id)}
                          className="px-3 py-1 text-sm text-red-400 rounded hover:bg-red-500/20 transition-colors"
                        >
                          Padam
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
