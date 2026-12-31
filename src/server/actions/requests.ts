"use server";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { processEmailBatch } from "@/server/email/worker";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { parseDbError, type ActionResult } from "@/lib/errors";
import { applyPurchaseImport, readExcel } from "@/server/import/purchase-import";
import { requesterName } from "@/lib/requester-name";

const uuid = z.string().uuid();
const money = z.union([z.string(), z.number()]).transform(String).refine((s) => /^\d{1,15}(\.\d{1,2})?$/.test(s), "invalidNumber");
const qty = z.union([z.string(), z.number()]).transform(String).refine((s) => /^\d{1,12}(\.\d{1,3})?$/.test(s) && Number(s) > 0, "positive");
const text = (max: number) => z.string().trim().max(max);
const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).optional();
const classification = z.enum(["steel", "carton", "subcontract_sewing", "other"]);

const NOTIFYING = new Set(["submit_request", "act_on_task", "add_comment", "record_payment", "confirm_payment", "complete_post_review", "record_purchase_execution"]);

/** Saves the requester name typed on the form; skipped when it is unchanged, so nothing calls the database for it needlessly. */
async function saveRequesterName(requestId: string, name: string | undefined): Promise<ActionResult<null> | null> {
  if (name === undefined) return null;
  const supabase = await createClient();
  const { data: row } = await supabase.from("requests").select("*, requester:profiles!requests_requester_id_fkey(full_name)").eq("id", requestId).maybeSingle();
  if (!row || requesterName(row as never) === name.replace(/\s+/g, " ").trim()) return null;
  return rpc<null>("set_requester_name", { p_request: requestId, p_name: name });
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<ActionResult<T>> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, error: parseDbError(error) };
  // Deliver queued notification emails right after the response (the cron job is the safety net).
  if (NOTIFYING.has(fn)) after(() => processEmailBatch(25).catch((e) => console.error("[email] batch failed", e)));
  return { ok: true, data: data as T };
}

const bad = (detail?: string): ActionResult<never> => ({ ok: false, error: { code: "INVALID_ACTION", detail } });

// ---------------------------------------------------------------------------
const createSchema = z.object({ type: z.enum(["purchase", "payment"]), company: uuid, department: uuid, title: text(200).min(3), classification, request_no: text(40).optional() });

export async function createRequestAction(_prev: ActionResult<string> | undefined, formData: FormData): Promise<ActionResult<string>> {
  const { excel: _excel, ...fields } = Object.fromEntries(formData);
  const p = createSchema.safeParse(fields);
  if (!p.success) return { ok: false, error: { code: "VALIDATION_FAILED", detail: "TITLE_REQUIRED" } };
  // Tom (2026-12-25): the requester types the ĐNMH number (DNMH_YYMMDD_CAT_NNN); the PO code is optional, in the form
  const requestNo = p.data.type === "purchase" ? (p.data.request_no ?? "").trim().toUpperCase() : "";
  if (p.data.type === "purchase" && !requestNo) return { ok: false, error: { code: "REQUEST_NO_REQUIRED" } };
  const r = await rpc<string>("create_request", { p_type: p.data.type, p_company: p.data.company, p_department: p.data.department, p_title: p.data.title,
    p_classification: p.data.classification, ...(requestNo ? { p_request_no: requestNo } : {}) });
  if (!r.ok) return r;
  // Tom (2026-12-29): a ĐNMH can start from the company's Excel form; the draft is filled in from the file
  const file = formData.get("excel");
  if (p.data.type === "purchase" && file instanceof File && file.size > 0) {
    const x = await readExcel(formData);
    const q = new URLSearchParams({ imported: "1" });
    if ("error" in x) q.set("w", "FILE_UNREADABLE");
    else {
      const imp = await applyPurchaseImport(r.data, x.parsed, { name: x.file.name, bytes: x.bytes });
      const w = imp.ok ? imp.data.warnings : ["IMPORT_FAILED"];
      if (w.length) q.set("w", w.join(","));
      if (imp.ok && imp.data.requestNo) q.set("no", imp.data.requestNo);
    }
    redirect(`/requests/${r.data}/edit?${q}`);
  }
  redirect(`/requests/${r.data}/edit`);
}

/** Form-action variant (errors surface via the error boundary). */
export async function duplicateFormAction(requestId: string): Promise<void> {
  const r = await duplicateAction(requestId);
  if (r && !r.ok) throw new Error(r.error.code);
}

// ---------------------------------------------------------------------------
const purchaseItem = z.object({
  id: uuid.optional().or(z.literal("")), item_code: text(50).optional(), item_name: text(300).min(1), specification: text(500).optional(),
  unit: text(30).min(1), quantity: qty, unit_price: money, notes: text(500).optional(),
});
const purchaseData = z.object({
  title: text(200).min(3).optional(), department_id: uuid.optional(), classification: classification.optional(),
  required_delivery_date: optDate, delivery_location: text(300).optional(), purpose: text(2000).optional(),
  items: z.array(purchaseItem).max(500).optional(),
  po_code: text(60).optional(), request_no: text(40).optional(), requester_name: text(120).optional(),
}).strict();

export async function savePurchaseAction(requestId: string, lockVersion: number, data: unknown): Promise<ActionResult<number>> {
  const p = purchaseData.safeParse(data);
  if (!uuid.safeParse(requestId).success || !p.success) return bad(p.error?.issues[0]?.path.join("."));
  const { po_code: poCode, request_no: requestNo, requester_name: reqName, ...rest } = p.data;
  const r = await rpc<number>("save_purchase_request", { p_request: requestId, p_lock_version: lockVersion, p_data: rest });
  if (r.ok && requestNo !== undefined && requestNo.trim() !== "") {
    const c = await rpc<null>("set_request_no", { p_request: requestId, p_no: requestNo });
    if (!c.ok) { revalidatePath(`/requests/${requestId}`); return c; }
  }
  if (r.ok) {
    const n = await saveRequesterName(requestId, reqName);
    if (n && !n.ok) { revalidatePath(`/requests/${requestId}`); return n; }
  }
  if (r.ok && poCode !== undefined) {
    const c = await rpc<null>("set_po_code", { p_request: requestId, p_code: poCode });
    if (!c.ok) { revalidatePath(`/requests/${requestId}`); return c; }
  }
  revalidatePath(`/requests/${requestId}`);
  return r;
}

const quotationSchema = z.object({
  id: uuid.optional(), supplier_id: uuid, quotation_ref: text(100).optional(), quotation_date: optDate, contact_info: text(300).optional(),
  delivery_lead_time: text(200).optional(), payment_terms: text(300).optional(), warranty: text(300).optional(),
  freight_cost: money.optional(), other_cost: money.optional(), vat_rate: z.union([z.string(), z.number()]).transform(String).refine((s) => /^\d{1,3}(\.\d{1,2})?$/.test(s) && Number(s) <= 100),
  is_comparable: z.boolean().optional(), notes: text(1000).optional(),
  items: z.array(z.object({ pr_item_id: uuid, unit_price: money })).max(500),
}).strict();

export async function saveQuotationAction(requestId: string, lockVersion: number, q: unknown): Promise<ActionResult<string>> {
  const p = quotationSchema.safeParse(q);
  if (!p.success) return bad(p.error.issues[0]?.path.join("."));
  const r = await rpc<string>("save_quotation", { p_request: requestId, p_lock_version: lockVersion, p_quotation: p.data });
  revalidatePath(`/requests/${requestId}`);
  return r;
}

export async function deleteQuotationAction(requestId: string, lockVersion: number, quotationId: string) {
  const r = await rpc<number>("delete_quotation", { p_request: requestId, p_lock_version: lockVersion, p_quotation: quotationId });
  revalidatePath(`/requests/${requestId}`);
  return r;
}

export async function confirmSupplierAction(requestId: string, lockVersion: number, quotationId: string, reason: string) {
  const r = await rpc<number>("confirm_supplier_selection", { p_request: requestId, p_lock_version: lockVersion, p_quotation: quotationId, p_reason: reason.slice(0, 1000) });
  revalidatePath(`/requests/${requestId}`);
  return r;
}

export async function setQuotationExceptionAction(requestId: string, lockVersion: number, enabled: boolean, reason: string) {
  return rpc<number>("set_quotation_exception", { p_request: requestId, p_lock_version: lockVersion, p_enabled: enabled, p_reason: reason.slice(0, 2000) });
}

// ---------------------------------------------------------------------------
const paymentData = z.object({
  title: text(200).min(3).optional(), department_id: uuid.optional(), classification: classification.optional(),
  related_purchase_request_id: uuid.or(z.literal("")).optional(), po_reference: text(100).optional(), grn_reference: text(100).optional(),
  invoice_no: text(100).optional(), invoice_date: optDate, payment_purpose: text(2000).optional(), payment_type: z.enum(["regular", "advance"]).optional(),
  payment_due_date: optDate, payment_method: z.enum(["bank_transfer", "cash"]).optional(), beneficiary_name: text(300).optional(),
  bank_account_no: text(50).optional(), bank_name: text(200).optional(), supplier_id: uuid.or(z.literal("")).optional(), accounting_note: text(2000).optional(),
  items: z.array(z.object({ id: uuid.optional().or(z.literal("")), description: text(500).min(1), amount: money.refine((s) => Number(s) > 0, "positive"), notes: text(500).optional(),
    purchase_request_id: uuid.optional() })).max(500).optional(),
  purchase_ids: z.array(uuid).max(50).optional(),
  requester_name: text(120).optional(),
}).strict();

export async function savePaymentAction(requestId: string, lockVersion: number, data: unknown): Promise<ActionResult<number>> {
  const p = paymentData.safeParse(data);
  if (!uuid.safeParse(requestId).success || !p.success) return bad(p.error?.issues[0]?.path.join("."));
  const { requester_name: reqName, ...fields } = p.data;
  let r = await rpc<number>("save_payment_request", { p_request: requestId, p_lock_version: lockVersion, p_data: fields });
  // until payment_many_purchases.sql runs, the database knows only one related ĐNMH: save the first one
  if (!r.ok && r.error.code === "FIELD_NOT_EDITABLE" && r.error.detail === "purchase_ids" && fields.purchase_ids) {
    const { purchase_ids: ids, ...rest } = fields;
    r = await rpc<number>("save_payment_request", { p_request: requestId, p_lock_version: lockVersion,
      p_data: { ...rest, related_purchase_request_id: ids[0] ?? "", ...(rest.items ? { items: rest.items.map(({ purchase_request_id: _p, ...i }) => i) } : {}) } });
  }
  if (r.ok) {
    const n = await saveRequesterName(requestId, reqName);
    if (n && !n.ok) { revalidatePath(`/requests/${requestId}`); return n; }
  }
  revalidatePath(`/requests/${requestId}`);
  return r;
}

// ---------------------------------------------------------------------------
export async function submitRequestAction(requestId: string, lockVersion: number, idempotencyKey: string) {
  if (!uuid.safeParse(requestId).success) return bad();
  const r = await rpc<{ status: string; route: string }>("submit_request", { p_request: requestId, p_lock_version: lockVersion, p_idempotency_key: idempotencyKey });
  revalidatePath(`/requests/${requestId}`);
  revalidatePath("/inbox");
  return r;
}

const decisionSchema = z.object({
  taskId: uuid, action: z.enum(["approve", "confirm_review", "return", "reject"]), revision: z.number().int().positive(),
  comment: z.string().max(4000).optional(), key: z.string().min(8).max(100), returnTo: uuid.optional(),
});

export async function decideAction(input: z.input<typeof decisionSchema>) {
  const p = decisionSchema.safeParse(input);
  if (!p.success) return bad();
  const supabase = await createClient();
  const { data: allowed } = await supabase.rpc("check_rate_limit", { p_bucket: "decision-ui", p_max: 60, p_window_seconds: 60 });
  if (allowed === false) return { ok: false as const, error: { code: "RATE_LIMITED" } };
  const r = await rpc<{ status: string; request_id: string }>("act_on_task", {
    p_task: p.data.taskId, p_action: p.data.action, p_expected_revision: p.data.revision, p_comment: p.data.comment ?? null,
    p_idempotency_key: p.data.key, p_return_to_stage: p.data.returnTo ?? null,
  });
  if (r.ok) {
    revalidatePath(`/requests/${r.data.request_id}`);
    revalidatePath("/inbox");
    revalidatePath("/dashboard");
  }
  return r;
}

export async function addCommentAction(requestId: string, body: string, mentions: string[]) {
  const p = z.object({ requestId: uuid, body: z.string().trim().min(1).max(4000), mentions: z.array(uuid).max(10) }).safeParse({ requestId, body, mentions });
  if (!p.success) return bad();
  const r = await rpc<string>("add_comment", { p_request: requestId, p_body: p.data.body, p_mentions: p.data.mentions });
  revalidatePath(`/requests/${requestId}`);
  return r;
}

export async function duplicateAction(requestId: string) {
  const r = await rpc<string>("duplicate_request", { p_request: requestId });
  if (!r.ok) return r;
  redirect(`/requests/${r.data}/edit`);
}

export async function recordExecutionAction(requestId: string, po: string, key: string) {
  const r = await rpc("record_purchase_execution", { p_request: requestId, p_po_reference: po.slice(0, 100), p_idempotency_key: key });
  revalidatePath(`/requests/${requestId}`);
  return r;
}

const paymentRecordSchema = z.object({
  requestId: uuid, amount: money.refine((s) => Number(s) > 0), paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), method: z.enum(["bank_transfer", "cash"]),
  bankRef: text(100).optional(), evidence: uuid.optional().or(z.literal("")), note: text(1000).optional(),
});
export async function recordPaymentAction(input: z.input<typeof paymentRecordSchema>) {
  const p = paymentRecordSchema.safeParse(input);
  if (!p.success) return bad();
  const r = await rpc<string>("record_payment", {
    p_request: p.data.requestId, p_amount: p.data.amount, p_paid_at: p.data.paidAt, p_method: p.data.method,
    p_bank_reference: p.data.bankRef ?? null, p_evidence_document: p.data.evidence || null, p_note: p.data.note ?? null,
  });
  revalidatePath(`/requests/${p.data.requestId}`);
  revalidatePath("/payment-records");
  return r;
}

export async function confirmPaymentAction(recordId: string, requestId: string) {
  const r = await rpc("confirm_payment", { p_record: recordId });
  revalidatePath(`/requests/${requestId}`);
  revalidatePath("/payment-records");
  revalidatePath("/inbox");
  return r;
}

export async function voidPaymentAction(recordId: string, requestId: string, reason: string) {
  const r = await rpc("void_payment_record", { p_record: recordId, p_reason: reason.slice(0, 500) });
  revalidatePath(`/requests/${requestId}`);
  return r;
}

export async function completePostReviewAction(reviewId: string, requestId: string, result: "ok" | "exception", note: string) {
  const r = await rpc("complete_post_review", { p_review: reviewId, p_result: result, p_note: note.slice(0, 2000) });
  revalidatePath(`/requests/${requestId}`);
  revalidatePath("/post-review");
  revalidatePath("/inbox");
  return r;
}

const supplierSchema = z.object({
  name: text(300).min(2), code: text(30).optional(), tax_code: text(30).optional(), contact_name: text(200).optional(), phone: text(50).optional(),
  email: z.string().email().max(254).or(z.literal("")).optional(), address: text(500).optional(), bank_account_no: text(50).optional(),
  bank_name: text(200).optional(), is_active: z.boolean().optional(),
});
export async function upsertSupplierAction(companyId: string, id: string | null, data: unknown) {
  const p = supplierSchema.safeParse(data);
  if (!p.success) return bad(p.error.issues[0]?.path.join("."));
  const r = await rpc<string>("upsert_supplier", { p_company: companyId, p_id: id, p_data: p.data });
  revalidatePath("/suppliers");
  return r;
}

export async function markNotificationsReadAction(ids: string[] | null) {
  const r = await rpc<number>("mark_notifications_read", { p_ids: ids });
  revalidatePath("/notifications");
  revalidatePath("/", "layout");
  return r;
}

export async function previewRouteAction(type: "purchase" | "payment", classification: string, amount: string) {
  if (!classification.match(/^[a-z_]{2,30}$/) || !/^\d{1,15}$/.test(amount)) return bad();
  return rpc<string | null>("preview_route", { p_type: type, p_classification: classification, p_amount: amount });
}

/** Requester: delete an own draft. Super Admin: delete any request (a reason is required unless it is a draft). */
export async function deleteRequestAction(requestId: string, reason: string): Promise<ActionResult<string>> {
  if (!uuid.safeParse(requestId).success) return bad();
  const r = await rpc<{ request_no: string }>("delete_request", { p_request: requestId, p_reason: reason.trim().slice(0, 500) || null });
  if (!r.ok) return r;
  revalidatePath("/requests");
  revalidatePath("/admin/requests");
  return { ok: true, data: r.data.request_no };
}

const sheetRow = z.object({ id: uuid.optional().or(z.literal("")), supplier_name: text(200), total: z.string().max(30), delivery: text(200), note: text(1000) });
const quotationSheet = z.object({ rows: z.array(sheetRow).max(10), selected: z.number().int().min(0).max(9).nullable(), reason: text(1000) }).strict();

/** Saves the whole quotation comparison table (entered cell by cell, like the Excel form). Returns the new lock version. */
export async function saveQuotationSheetAction(requestId: string, lockVersion: number, sheet: unknown): Promise<ActionResult<{ lock: number; ids: (string | null)[]; dups?: number[] }>> {
  const p = quotationSheet.safeParse(sheet);
  if (!uuid.safeParse(requestId).success || !p.success) return bad(p.error?.issues[0]?.path.join("."));
  const r = await rpc<{ lock: number; ids: (string | null)[]; dups?: number[] }>("save_quotation_sheet", { p_request: requestId, p_lock_version: lockVersion, p_sheet: p.data });
  return r.ok ? { ok: true, data: r.data } : r;
}

/** "Tạo đề nghị thanh toán" from an approved purchase request: a payment draft already linked to it (Tom, 2026-12-21). */
export async function createPaymentFromPurchaseAction(purchaseId: string): Promise<ActionResult<string>> {
  if (!uuid.safeParse(purchaseId).success) return bad();
  const supabase = await createClient();
  const { data: p } = await supabase.from("requests")
    .select("id, request_no, title, company_id, department_id, classification, total_amount, status, request_type, requester_id, po_code")
    .eq("id", purchaseId).maybeSingle();
  if (!p || p.request_type !== "purchase") return { ok: false, error: { code: "NOT_FOUND" } };
  if (!["approved", "in_execution", "completed"].includes(p.status)) return { ok: false, error: { code: "INVALID_STATE" } };
  const { data: me } = await supabase.auth.getUser();
  if (p.requester_id !== me.user?.id) return { ok: false, error: { code: "PURCHASE_NOT_YOURS" } };
  // the recommended supplier becomes the beneficiary
  const { data: pr } = await supabase.from("purchase_requests").select("selected_quotation_id, purpose").eq("request_id", p.id).maybeSingle();
  const { data: q } = pr?.selected_quotation_id
    ? await supabase.from("supplier_quotations").select("supplier_id").eq("id", pr.selected_quotation_id).maybeSingle() : { data: null };
  const { data: supplier } = q?.supplier_id ? await supabase.from("suppliers").select("id, name, bank_account_no, bank_name").eq("id", q.supplier_id).maybeSingle() : { data: null };
  const created = await rpc<string>("create_request", { p_type: "payment", p_company: p.company_id, p_department: p.department_id,
    p_title: `Thanh toán: ${p.title}`.slice(0, 200), p_classification: p.classification });
  if (!created.ok) return created;
  const { data: lock } = await supabase.from("requests").select("lock_version").eq("id", created.data).single();
  const saved = await rpc<number>("save_payment_request", { p_request: created.data, p_lock_version: lock?.lock_version ?? 0, p_data: {
    related_purchase_request_id: p.id, payment_type: "regular", payment_method: "bank_transfer",
    ...(p.po_code ? { po_reference: p.po_code } : {}), ...(pr?.purpose ? { payment_purpose: pr.purpose } : {}),
    ...(supplier ? { supplier_id: supplier.id, beneficiary_name: supplier.name,
      ...(supplier.bank_account_no ? { bank_account_no: supplier.bank_account_no } : {}), ...(supplier.bank_name ? { bank_name: supplier.bank_name } : {}) } : {}),
    items: [{ description: `Thanh toán theo ${p.request_no}`, amount: String(Math.round(Number(p.total_amount))) }],
  } });
  if (!saved.ok) return saved;
  return { ok: true, data: created.data };
}
