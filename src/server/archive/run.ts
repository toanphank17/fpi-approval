import "server-only";
import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { Drive, googleConfigured } from "./drive";
import { renderFormPdf } from "./form-pdf";
import { weekFolderName } from "@/lib/archive-week";

const BUCKET = "request-documents";
const ROOT_NAME = "DP Approval - Lưu trữ";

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
 * Moves the files of requests finished more than `archive_after_days` ago to Drive, with the request's form as PDF:
 * <root>/<YYYY-MM>/<Tuần N (dd-mm đến dd-mm)>/<ĐNMH no>/<request no> - <file name>. A linked ĐNTT goes into its ĐNMH's folder (Tom, 2026-12-28);
 * an ĐNTT without one gets its own folder. A file is removed from Supabase Storage only after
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
  const fileName = (n: string) => n.replace(/[\\/]/g, "-");
  for (const r of (due ?? []) as { request_id: string; request_no: string; finished_at: string; group_no: string; group_date: string }[]) {
    try {
      const month = await drive.folder(String(r.group_date).slice(0, 7), root);
      const week = await drive.folder(weekFolderName(String(r.group_date)), month);
      const folder = await drive.folder(fileName(r.group_no), week);
      const { data: prev } = await admin.from("request_archives").select("form_file_id").eq("request_id", r.request_id).maybeSingle();
      let formId = (prev?.form_file_id as string | null) ?? null;
      if (!formId) {
        const pdf = await renderFormPdf(r.request_id, admin);
        if (pdf) formId = await drive.upload(`${fileName(r.request_no)}.pdf`, "application/pdf", pdf, folder, r.request_no);
      }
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
        const name = `${fileName(r.request_no)} - ${v.status === "superseded" ? `v${v.version_no} (cũ) - ` : ""}${v.original_filename}`;
        const fileId = await drive.upload(name, v.mime_type, bytes, folder, `${r.request_no} · sha256 ${v.sha256}`);
        const { error: aErr } = await admin.from("document_archives").insert({ version_id: v.id, request_id: r.request_id, drive_file_id: fileId });
        if (aErr) { result.errors.push(`${r.request_no}: ${aErr.message}`); continue; }
        await admin.storage.from(BUCKET).remove([v.storage_path]);
        moved++;
      }
      await admin.from("request_archives").upsert({ request_id: r.request_id, drive_folder_id: folder, file_count: already.size + moved, form_file_id: formId, archived_at: new Date().toISOString() });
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

/**
 * The scheduled archive (Tom, 2026-12-28): a round starts every `archive_every_days` days (14) and keeps going
 * on the following daily cron runs until no request is left to move, so a large backlog never times out.
 */
export async function runScheduledArchive() {
  const admin = createAdminClient();
  const { data: conn } = await admin.from("drive_connection").select("round_started_at, round_open").eq("id", 1).maybeSingle();
  if (!conn) return { skipped: "drive not connected" };
  const { data: st } = await admin.from("system_settings").select("value").eq("key", "archive_every_days").maybeSingle();
  const every = Number(st?.value ?? 14) || 14;
  const started = conn.round_started_at ? new Date(conn.round_started_at as string).getTime() : 0;
  // a few hours of slack, so a round started at 08:00 is due again at 08:00 two weeks later
  const due = conn.round_open || !started || Date.now() - started >= every * 86_400_000 - 6 * 3_600_000;
  if (!due) return { skipped: `next round ${new Date(started + every * 86_400_000).toISOString().slice(0, 10)}` };
  if (!conn.round_open) await admin.from("drive_connection").update({ round_started_at: new Date().toISOString(), round_open: true }).eq("id", 1);
  const t0 = Date.now();
  const total = { requests: 0, files: 0, errors: [] as string[] };
  while (Date.now() - t0 < 40_000) {
    const r = await runArchive(10);
    total.requests += r.requests; total.files += r.files; total.errors.push(...r.errors);
    if (r.skipped || r.requests === 0) break;
  }
  const { data: left } = await admin.rpc("archive_candidates", { p_limit: 1 });
  // requests that failed stay for the next round, not for every day
  const open = ((left ?? []) as unknown[]).length > 0 && total.requests > 0;
  await admin.from("drive_connection").update({ round_open: open }).eq("id", 1);
  return { ...total, round_open: open };
}
