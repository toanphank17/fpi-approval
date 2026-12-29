import "server-only";
import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseDbError, type ActionResult } from "@/lib/errors";
import { parsePurchaseExcel, type ImportedPurchase } from "@/lib/import/purchase-excel";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MAX_BYTES = 4 * 1024 * 1024;
const BUCKET = "request-documents";

export type ImportPreview = ImportedPurchase & { suggestedNo: string | null; itemsTotal: string };

export async function readExcel(formData: FormData): Promise<{ file: File; bytes: Uint8Array; parsed: ImportedPurchase } | { error: string }> {
  const file = formData.get("excel");
  if (!(file instanceof File) || file.size === 0) return { error: "IMPORT_NO_FILE" };
  if (file.size > MAX_BYTES) return { error: "IMPORT_TOO_LARGE" };
  if (!/\.xlsx$/i.test(file.name)) return { error: "IMPORT_NOT_XLSX" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) return { error: "IMPORT_NOT_XLSX" };
  try {
    return { file, bytes, parsed: await parsePurchaseExcel(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer) };
  } catch (e) {
    return { error: e instanceof Error && e.message === "NO_PURCHASE_SHEET" ? "IMPORT_NO_SHEET" : "IMPORT_UNREADABLE" };
  }
}

const itemSchema = z.object({ item_code: z.string().max(50), item_name: z.string().min(1).max(300), specification: z.string().max(500), unit: z.string().min(1).max(30),
  quantity: z.string().regex(/^\d{1,12}(\.\d{1,3})?$/).refine((s) => Number(s) > 0), unit_price: z.string().regex(/^\d{1,15}$/) });

/**
 * Fills a ĐNMH draft from the Excel form: items, purpose, delivery date and place, classification, the quotation
 * comparison and the recommended supplier. The Excel file is attached to the request too (it holds the original quotes).
 * Fields the file does not state clearly are left as they are and reported back as warnings; nothing is guessed.
 */
export async function applyPurchaseImport(requestId: string, parsed: ImportedPurchase, file: { name: string; bytes: Uint8Array } | null): Promise<ActionResult<{ warnings: string[]; requestNo: string | null }>> {
  const supabase = await createClient();
  const warnings = [...parsed.warnings];
  const { data: req } = await supabase.from("requests").select("lock_version, classification, request_no, request_type, status").eq("id", requestId).maybeSingle();
  if (!req || req.request_type !== "purchase") return { ok: false, error: { code: "NOT_FOUND" } };
  if (!["draft", "returned"].includes(req.status)) return { ok: false, error: { code: "INVALID_STATE" } };

  const items = parsed.items.filter((i) => itemSchema.safeParse(i).success);
  if (items.length < parsed.items.length) warnings.push(`ITEMS_SKIPPED:${parsed.items.length - items.length}`);
  const data: Record<string, unknown> = {};
  if (parsed.purpose) data.purpose = parsed.purpose;
  if (parsed.requiredDeliveryDate) data.required_delivery_date = parsed.requiredDeliveryDate;
  if (parsed.deliveryLocation) data.delivery_location = parsed.deliveryLocation;
  if (items.length) data.items = items;
  const classChanged = !!parsed.classification && parsed.classification !== req.classification;
  if (classChanged) data.classification = parsed.classification;

  const call = async <T,>(fn: string, args: Record<string, unknown>): Promise<ActionResult<T>> => {
    const { data: d, error } = await supabase.rpc(fn, args);
    return error ? { ok: false, error: parseDbError(error) } : { ok: true, data: d as T };
  };
  let lock = req.lock_version as number;
  if (Object.keys(data).length) {
    const r = await call<number>("save_purchase_request", { p_request: requestId, p_lock_version: lock, p_data: data });
    if (!r.ok) return r;
    lock = r.data;
  }
  if (parsed.requesterName) {
    const n = await call<null>("set_requester_name", { p_request: requestId, p_name: parsed.requesterName });
    if (!n.ok) warnings.push("REQUESTER_NAME_NOT_SET");
  }
  let requestNo: string | null = null;
  if (classChanged) {
    // the number carries the category (THEP / THUNG / MAY / KHAC), so it follows the classification read from the file
    const s = await call<string>("suggest_request_no", { p_classification: parsed.classification });
    if (s.ok && s.data) {
      const set = await call<null>("set_request_no", { p_request: requestId, p_no: s.data });
      if (set.ok) requestNo = s.data; else warnings.push("REQUEST_NO_NOT_CHANGED");
    }
    const { data: l } = await supabase.from("requests").select("lock_version").eq("id", requestId).single();
    lock = (l?.lock_version as number) ?? lock;
  }
  if (parsed.quotes.length) {
    const { data: existing } = await supabase.from("supplier_quotations").select("id").eq("request_id", requestId).order("position", { nullsFirst: false }).order("created_at");
    const rows = parsed.quotes.map((q, i) => ({ id: existing?.[i]?.id ?? "", ...q }));
    const r = await call<{ lock: number }>("save_quotation_sheet", { p_request: requestId, p_lock_version: lock,
      p_sheet: { rows, selected: parsed.selected, reason: parsed.reason } });
    if (!r.ok) return r;
  }
  if (file) {
    // keep the original Excel with the request: it holds the suppliers' quotes
    try {
      const sha = createHash("sha256").update(file.bytes).digest("hex");
      const prep = await call<{ version_id: string; storage_path: string }>("prepare_document_upload", {
        p_request: requestId, p_category: "supplier_quotation", p_document: null, p_title: null,
        p_filename: file.name.slice(0, 255), p_mime: XLSX, p_size: file.bytes.byteLength, p_sha256: sha });
      if (!prep.ok) throw new Error(prep.error.code);
      const { data: auth } = await supabase.auth.getUser();
      const admin = createAdminClient();
      const up = await admin.storage.from(BUCKET).upload(prep.data.storage_path, file.bytes, { contentType: XLSX, upsert: false });
      if (up.error) throw new Error(up.error.message);
      const { error } = await admin.rpc("finalize_document_upload", { p_version: prep.data.version_id, p_actor: auth.user?.id, p_sha256: sha, p_size: file.bytes.byteLength });
      if (error) throw new Error(parseDbError(error).code);
    } catch {
      warnings.push("FILE_NOT_ATTACHED");
    }
  }
  revalidatePath(`/requests/${requestId}`);
  return { ok: true, data: { warnings, requestNo } };
}

export async function suggestNo(classification: string | null) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("suggest_request_no", { p_classification: classification ?? "other" });
  return (data as string | null) ?? null;
}
