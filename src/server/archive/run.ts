import "server-only";
import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { Drive, googleConfigured } from "./drive";

const BUCKET = "request-documents";
const ROOT_NAME = "FPI Approval System - Lưu trữ";

type Conn = { account_email: string; refresh_token: string; root_folder_id: string | null };

/** The connected Drive, or null when no Google account is connected yet. */
export async function connectedDrive() {
  if (!googleConfigured()) return null;
  const admin = createAdminClient();
  const { data } = await admin.from("drive_connection").select("account_email, refresh_token, root_folder_id").eq("id", 1).maybeSingle();
  const conn = data as Conn | null;
  if (!conn) return null;
  return { conn, drive: await Drive.fromRefreshToken(conn.refresh_token) };
}

/**
 * Moves the files of requests finished more than `archive_after_days` ago to Drive:
 * <root>/<year>/<month>/<request no>/<category> - <file name>. A file is removed from Supabase Storage only after
 * Drive holds a byte-identical copy (same SHA-256 as recorded at upload).
 */
export async function runArchive(limit = 20) {
  const admin = createAdminClient();
  const result = { requests: 0, files: 0, errors: [] as string[], skipped: "" };
  const c = await connectedDrive().catch((e) => { result.errors.push(String(e instanceof Error ? e.message : e)); return null; });
  if (!c) { result.skipped = result.errors.length ? "drive error" : "drive not connected"; return result; }
  const { drive, conn } = c;
  let root = conn.root_folder_id;
  if (!root) {
    root = await drive.folder(ROOT_NAME);
    await admin.from("drive_connection").update({ root_folder_id: root }).eq("id", 1);
  }
  const { data: due, error } = await admin.rpc("archive_candidates", { p_limit: limit });
  if (error) { result.errors.push(error.message); return result; }
  for (const r of (due ?? []) as { request_id: string; request_no: string; finished_at: string }[]) {
    try {
      const d = new Date(r.finished_at);
      const year = await drive.folder(String(d.getUTCFullYear()), root);
      const month = await drive.folder(String(d.getUTCMonth() + 1).padStart(2, "0"), year);
      const folder = await drive.folder(r.request_no.replace(/[\\/]/g, "-"), month);
      const { data: versions } = await admin.from("document_versions")
        .select("id, storage_path, original_filename, mime_type, sha256, category, version_no, status")
        .eq("request_id", r.request_id).in("status", ["active", "superseded"]);
      const { data: done } = await admin.from("document_archives").select("version_id").eq("request_id", r.request_id);
      const already = new Set((done ?? []).map((x) => x.version_id as string));
      let moved = 0;
      for (const v of versions ?? []) {
        if (already.has(v.id)) continue;
        const { data: blob, error: dErr } = await admin.storage.from(BUCKET).download(v.storage_path);
        if (dErr || !blob) { result.errors.push(`${r.request_no}: ${v.original_filename}: missing in storage`); continue; }
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (createHash("sha256").update(bytes).digest("hex") !== v.sha256) { result.errors.push(`${r.request_no}: ${v.original_filename}: checksum mismatch, kept`); continue; }
        const name = `${v.category} - ${v.status === "superseded" ? `v${v.version_no} (cũ) - ` : ""}${v.original_filename}`;
        const fileId = await drive.upload(name, v.mime_type, bytes, folder, `${r.request_no} · sha256 ${v.sha256}`);
        const { error: aErr } = await admin.from("document_archives").insert({ version_id: v.id, request_id: r.request_id, drive_file_id: fileId });
        if (aErr) { result.errors.push(`${r.request_no}: ${aErr.message}`); continue; }
        await admin.storage.from(BUCKET).remove([v.storage_path]);
        moved++;
      }
      await admin.from("request_archives").upsert({ request_id: r.request_id, drive_folder_id: folder, file_count: already.size + moved, archived_at: new Date().toISOString() });
      result.requests++; result.files += moved;
    } catch (e) {
      result.errors.push(`${r.request_no}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  await admin.from("drive_connection").update({
    last_run_at: new Date().toISOString(),
    last_run_note: `${result.requests} đề nghị, ${result.files} file${result.errors.length ? `; lỗi: ${result.errors.slice(0, 3).join(" | ")}` : ""}`.slice(0, 1000),
  }).eq("id", 1);
  return result;
}
