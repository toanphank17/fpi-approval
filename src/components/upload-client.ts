"use client";
import { prepareUploadAction, finalizeUploadAction } from "@/server/actions/documents";
import type { ActionError } from "@/lib/errors";

export const MAX_FILE_SIZE = 25 * 1024 * 1024;
export const ALLOWED_MIME = [
  "application/pdf", "image/jpeg", "image/png", "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];

async function sha256Hex(file: File) {
  const buf = await file.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 1) server authorises + reserves a version  2) browser PUTs to a one-time signed URL (with progress)  3) server re-hashes and activates. */
export async function uploadFile(o: { requestId: string; file: File; category: string; documentId?: string; onProgress: (pct: number) => void }):
  Promise<{ ok: true; versionId: string } | { ok: false; error: ActionError }> {
  const sha = await sha256Hex(o.file);
  const prep = await prepareUploadAction({ requestId: o.requestId, category: o.category, documentId: o.documentId, filename: o.file.name, mime: o.file.type, size: o.file.size, sha256: sha });
  if (!prep.ok) return prep;
  const ok = await new Promise<boolean>((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", prep.data.signedUrl);
    xhr.setRequestHeader("Content-Type", o.file.type);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) o.onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300);
    xhr.onerror = () => resolve(false);
    xhr.send(o.file);
  });
  o.onProgress(100);
  if (!ok) return { ok: false, error: { code: "UNEXPECTED" } };
  const fin = await finalizeUploadAction(prep.data.versionId, o.requestId);
  if (!fin.ok) return fin;
  return { ok: true, versionId: prep.data.versionId };
}
