"use server";
import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseDbError, type ActionResult } from "@/lib/errors";
import { contentMatchesMime } from "@/lib/documents/sniff";

const BUCKET = "request-documents";
const prepSchema = z.object({
  requestId: z.string().uuid(), category: z.string().regex(/^[a-z_]{2,40}$/), documentId: z.string().uuid().optional(),
  filename: z.string().min(1).max(255), mime: z.string().max(120), size: z.number().int().positive().max(25 * 1024 * 1024),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

export async function prepareUploadAction(input: z.input<typeof prepSchema>): Promise<ActionResult<{ versionId: string; signedUrl: string }>> {
  const p = prepSchema.safeParse(input);
  if (!p.success) return { ok: false, error: { code: "INVALID_DOCUMENT" } };
  const supabase = await createClient();
  // authorisation, stage permission, type/size checks and version reservation happen in the database
  const { data, error } = await supabase.rpc("prepare_document_upload", {
    p_request: p.data.requestId, p_category: p.data.category, p_document: p.data.documentId ?? null, p_title: null,
    p_filename: p.data.filename, p_mime: p.data.mime, p_size: p.data.size, p_sha256: p.data.sha256,
  });
  if (error) return { ok: false, error: parseDbError(error) };
  const prep = data as { version_id: string; storage_path: string };
  // the service role only issues a one-time upload URL for the exact path the database reserved
  const admin = createAdminClient();
  const { data: signed, error: sErr } = await admin.storage.from(BUCKET).createSignedUploadUrl(prep.storage_path);
  if (sErr || !signed) return { ok: false, error: { code: "UNEXPECTED" } };
  return { ok: true, data: { versionId: prep.version_id, signedUrl: signed.signedUrl } };
}

export async function finalizeUploadAction(versionId: string, requestId: string): Promise<ActionResult<null>> {
  if (!z.string().uuid().safeParse(versionId).success) return { ok: false, error: { code: "INVALID_DOCUMENT" } };
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { ok: false, error: { code: "NOT_AUTHENTICATED" } };
  // the uploader can read their own pending version row through RLS (they can view the request)
  const { data: v } = await supabase.from("document_versions").select("id, storage_path, mime_type, file_size, sha256, uploaded_by, status")
    .eq("id", versionId).maybeSingle();
  if (!v || v.uploaded_by !== auth.user.id || v.status !== "pending") return { ok: false, error: { code: "NOT_FOUND" } };
  const admin = createAdminClient();
  const { data: blob, error } = await admin.storage.from(BUCKET).download(v.storage_path);
  if (error || !blob) {
    await admin.rpc("reject_document_upload", { p_version: versionId, p_reason: "object missing" });
    return { ok: false, error: { code: "UNEXPECTED" } };
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (!contentMatchesMime(bytes, v.mime_type) || sha !== v.sha256 || bytes.byteLength !== Number(v.file_size)) {
    await admin.rpc("reject_document_upload", { p_version: versionId, p_reason: "integrity or type check failed" });
    await admin.storage.from(BUCKET).remove([v.storage_path]); // never-activated, unlocked object
    return { ok: false, error: { code: contentMatchesMime(bytes, v.mime_type) ? "CHECKSUM_MISMATCH" : "FILE_TYPE_NOT_ALLOWED" } };
  }
  const { error: fErr } = await admin.rpc("finalize_document_upload", { p_version: versionId, p_actor: auth.user.id, p_sha256: sha, p_size: bytes.byteLength });
  if (fErr) return { ok: false, error: parseDbError(fErr) };
  revalidatePath(`/requests/${requestId}`);
  return { ok: true, data: null };
}

export async function removeDocumentAction(documentId: string, requestId: string): Promise<ActionResult<null>> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_document", { p_document: documentId });
  if (error) return { ok: false, error: parseDbError(error) };
  revalidatePath(`/requests/${requestId}`);
  return { ok: true, data: null };
}

