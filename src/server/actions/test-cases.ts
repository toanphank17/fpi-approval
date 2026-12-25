"use server";
import { createHash, randomUUID } from "node:crypto";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseDbError } from "@/lib/errors";
import { requirePerm } from "@/server/session";
import { processEmailBatch } from "@/server/email/worker";

/**
 * Super Admin tool (Tom, 2026-12-21): create one real request for each approval route (purchase S/A/B first;
 * press again once they are approved for the linked payment S/A/B) in Đại Phát with the signed-in Super Admin as requester, and submit them, so the people who
 * hold each approval role get the real "needs your approval" emails. Every request is titled "[TEST] ..." and
 * can be deleted from Manage requests afterwards.
 */

export type TestCaseResult = { label: string; requestNo?: string; id?: string; status?: string; note?: string; error?: string };

const BUCKET = "request-documents";

/** A one-page placeholder PDF (only ASCII text), used as the attached quotation / invoice. */
function placeholderPdf(title: string): Uint8Array {
  const text = title.replace(/[^\x20-\x7e]/g, "?").replace(/[()\\]/g, "");
  const stream = `BT /F1 14 Tf 60 760 Td (TEST DOCUMENT - DP Approval) Tj 0 -24 Td (${text}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

type Db = Awaited<ReturnType<typeof createClient>>;

async function call<T>(db: Db, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) {
    const e = parseDbError(error);
    throw new Error(`${fn}: ${e.code}${e.detail ? ` (${e.detail})` : ""}`);
  }
  return data as T;
}

async function attach(db: Db, userId: string, requestId: string, category: string, title: string) {
  const bytes = placeholderPdf(title);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const prep = await call<{ version_id: string; storage_path: string }>(db, "prepare_document_upload", {
    p_request: requestId, p_category: category, p_document: null, p_title: null,
    p_filename: `TEST-${category}.pdf`, p_mime: "application/pdf", p_size: bytes.byteLength, p_sha256: sha,
  });
  const admin = createAdminClient();
  const up = await admin.storage.from(BUCKET).upload(prep.storage_path, bytes, { contentType: "application/pdf", upsert: false });
  if (up.error) throw new Error(`upload: ${up.error.message}`);
  const { error } = await admin.rpc("finalize_document_upload", { p_version: prep.version_id, p_actor: userId, p_sha256: sha, p_size: bytes.byteLength });
  if (error) throw new Error(`finalize_document_upload: ${parseDbError(error).code}`);
}

async function lockOf(db: Db, id: string) {
  const { data } = await db.from("requests").select("lock_version, request_no, status").eq("id", id).single();
  return data as { lock_version: number; request_no: string; status: string };
}

type Case =
  | { kind: "purchase"; label: string; classification: string; title: string; item: string; unit: string; qty: number; price: number; quotes: [string, number][] }
  | { kind: "payment"; label: string; route: "S" | "A" | "B"; title: string; lines: [string, number][] };

const CASES: Case[] = [
  { kind: "purchase", label: "ĐNMH tuyến S (thép)", classification: "steel", title: "[TEST] Mua thép tấm SS400 – tuyến S",
    item: "Thép tấm SS400 3mm", unit: "tấm", qty: 50, price: 600_000, quotes: [["[TEST] Thép Hòa Phát", 30_000_000], ["[TEST] Thép Pomina", 31_500_000]] },
  { kind: "purchase", label: "ĐNMH tuyến A (dưới 50 triệu)", classification: "other", title: "[TEST] Mua văn phòng phẩm – tuyến A",
    item: "Giấy A4 Double A", unit: "thùng", qty: 20, price: 650_000, quotes: [["[TEST] VPP Hồng Hà", 13_000_000], ["[TEST] VPP Thiên Long", 13_600_000]] },
  { kind: "purchase", label: "ĐNMH tuyến B (từ 50 triệu)", classification: "other", title: "[TEST] Mua máy nén khí – tuyến B",
    item: "Máy nén khí trục vít 15kW", unit: "bộ", qty: 1, price: 82_000_000,
    quotes: [["[TEST] Atlas Copco VN", 82_000_000], ["[TEST] Hitachi Air", 85_500_000], ["[TEST] Kaishan VN", 88_000_000]] },
  { kind: "payment", label: "ĐNTT tuyến S (từ ĐNMH tuyến S)", route: "S", title: "[TEST] Thanh toán thép tấm SS400 – tuyến S",
    lines: [["Thanh toán thép tấm SS400 3mm (50 tấm)", 30_000_000]] },
  { kind: "payment", label: "ĐNTT tuyến A (từ ĐNMH tuyến A)", route: "A", title: "[TEST] Thanh toán văn phòng phẩm – tuyến A",
    lines: [["Thanh toán giấy A4 (20 thùng)", 13_000_000]] },
  { kind: "payment", label: "ĐNTT tuyến B (từ ĐNMH tuyến B)", route: "B", title: "[TEST] Thanh toán máy nén khí – tuyến B",
    lines: [["Thanh toán máy nén khí trục vít 15kW", 82_000_000]] },
];

const isoDate = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

export async function createTestCasesAction(): Promise<{ ok: boolean; results: TestCaseResult[]; error?: string }> {
  const session = await requirePerm("admin.roles_admin");
  const db = await createClient();
  const admin = createAdminClient();

  // The requests belong to Đại Phát (the factory): its accountant and manager act first, then FPI.
  const { data: dp } = await admin.from("companies").select("id").eq("code", "DAI_PHAT").single();
  if (!dp) return { ok: false, results: [], error: "Không tìm thấy công ty Đại Phát (DAI_PHAT)." };
  const { data: mems } = await admin.from("company_memberships").select("department_id").eq("user_id", session.userId).eq("company_id", dp.id).eq("is_active", true);
  let department = mems?.find((m) => m.department_id)?.department_id as string | undefined;
  if (!department) {
    const { data: pur } = await admin.from("departments").select("id").eq("company_id", dp.id).eq("code", "PUR").maybeSingle();
    const { data: any } = await admin.from("departments").select("id").eq("company_id", dp.id).eq("is_active", true).limit(1).maybeSingle();
    department = (pur?.id ?? any?.id) as string | undefined;
    if (!department) return { ok: false, results: [], error: "Đại Phát chưa có phòng ban nào." };
    // the requester must belong to the company; give the Super Admin a (non-primary) membership in Đại Phát Purchasing
    const { error } = await admin.from("company_memberships").insert({ user_id: session.userId, company_id: dp.id, department_id: department, is_primary: false });
    if (error) return { ok: false, results: [], error: `Không thêm được thành viên Đại Phát: ${error.message}` };
  }

  // [TEST] requests this Super Admin already made (a deleted one disappears, so it is made again)
  const { data: mine } = await db.from("requests").select("id, request_no, title, status, request_type, route_code, classification")
    .eq("requester_id", session.userId).like("title", "[TEST]%");
  const existing = mine ?? [];
  const { data: links } = await db.from("payment_requests").select("related_purchase_request_id").not("related_purchase_request_id", "is", null);
  const linked = new Set((links ?? []).map((l) => l.related_purchase_request_id as string));

  const results: TestCaseResult[] = [];
  for (const c of CASES) {
    const res: TestCaseResult = { label: c.label };
    results.push(res);
    const same = existing.find((x) => x.title === c.title);
    if (same) { Object.assign(res, { id: same.id, requestNo: same.request_no, status: same.status, note: "đã có" }); continue; }
    let purchase: (typeof existing)[number] | undefined;
    if (c.kind === "payment") {
      // a payment always follows an approved purchase request of the same route
      purchase = existing.find((x) => x.request_type === "purchase" && x.title.endsWith(`tuyến ${c.route}`)
        && ["approved", "in_execution", "completed"].includes(x.status) && !linked.has(x.id));
      if (!purchase) { res.note = `chờ ĐNMH tuyến ${c.route} được duyệt xong, rồi bấm lại nút này`; continue; }
    }
    try {
      const poCode = c.kind === "purchase" ? await call<string>(db, "suggest_po_code", { p_classification: c.classification }) : null;
      const id = await call<string>(db, "create_request", { p_type: c.kind, p_company: dp.id, p_department: department, p_title: c.title,
        p_classification: c.kind === "purchase" ? c.classification : purchase!.classification, ...(poCode ? { p_po_code: poCode } : {}) });
      res.id = id;
      let lock = (await lockOf(db, id)).lock_version;
      if (c.kind === "purchase") {
        lock = await call<number>(db, "save_purchase_request", { p_request: id, p_lock_version: lock, p_data: {
          required_delivery_date: isoDate(14), delivery_location: "Kho nhà máy Đại Phát", purpose: "Đề nghị TEST để kiểm tra luồng duyệt và email. Có thể xóa sau khi kiểm tra.",
          items: [{ item_code: "TEST-01", item_name: c.item, unit: c.unit, quantity: String(c.qty), unit_price: String(c.price) }],
        } });
        const sheet = await call<{ lock: number }>(db, "save_quotation_sheet", { p_request: id, p_lock_version: lock, p_sheet: {
          rows: c.quotes.map(([name, total]) => ({ id: "", supplier_name: name, total: String(total), delivery: "7 ngày", note: "Báo giá TEST" })),
          selected: 0, reason: "Giá tốt nhất (TEST)",
        } });
        lock = sheet.lock;
        await attach(db, session.userId, id, "supplier_quotation", c.title);
      } else {
        const { data: pr } = await db.from("purchase_requests").select("selected_quotation_id").eq("request_id", purchase!.id).maybeSingle();
        const { data: q } = pr?.selected_quotation_id ? await db.from("supplier_quotations").select("supplier_id, supplier:suppliers(name)").eq("id", pr.selected_quotation_id).maybeSingle() : { data: null };
        const sup = (Array.isArray(q?.supplier) ? q?.supplier[0] : q?.supplier) as { name: string } | undefined;
        lock = await call<number>(db, "save_payment_request", { p_request: id, p_lock_version: lock, p_data: {
          related_purchase_request_id: purchase!.id,
          payment_type: "regular", payment_method: "bank_transfer", payment_purpose: `Thanh toán theo ${purchase!.request_no} (TEST). Có thể xóa sau khi kiểm tra.`,
          ...(q?.supplier_id ? { supplier_id: q.supplier_id } : {}), beneficiary_name: sup?.name ?? "[TEST] Nhà cung cấp",
          bank_account_no: "0000000000", bank_name: "Ngân hàng TEST", invoice_no: `TEST-${randomUUID().slice(0, 6).toUpperCase()}`,
          invoice_date: isoDate(0), payment_due_date: isoDate(7),
          items: c.lines.map(([description, amount]) => ({ description, amount: String(amount) })),
        } });
        await attach(db, session.userId, id, "vat_invoice", c.title);
        // the goods receipt note is normally added by the factory accountant; add it now if the form allows it
        await attach(db, session.userId, id, "goods_receipt_note", c.title).catch(() => undefined);
      }
      lock = (await lockOf(db, id)).lock_version;
      await call(db, "submit_request", { p_request: id, p_lock_version: lock, p_idempotency_key: randomUUID() });
      const done = await lockOf(db, id);
      res.requestNo = done.request_no;
      res.status = done.status;
      res.note = "đã gửi duyệt";
    } catch (e) {
      res.error = e instanceof Error ? e.message : String(e);
      if (res.id) res.requestNo = (await lockOf(db, res.id).catch(() => null))?.request_no;
    }
  }
  // send the "needs your approval" emails now instead of waiting for the daily job
  after(async () => {
    for (let i = 0; i < 10; i++) {
      const r = await processEmailBatch(25).catch((e) => { console.error("[email] batch failed", e); return null; });
      if (!r || r.claimed < 25) break;
    }
  });
  revalidatePath("/admin/requests");
  return { ok: results.every((r) => !r.error), results };
}
