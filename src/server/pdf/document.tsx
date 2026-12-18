import path from "node:path";
import { Document, Font, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { RequestBundle } from "@/server/request-bundle";
import { formatVnd } from "@/lib/domain/money";
import { formatDate, formatDateTime, formatFileSize } from "@/lib/domain/format";
import { vndToEnglishWords, vndToVietnameseWords } from "@/lib/domain/vnd-words";
import { one } from "@/server/queries";

const fontDir = path.join(process.cwd(), "src/assets/fonts");
Font.register({ family: "Inter", fonts: [
  { src: path.join(fontDir, "Inter-Regular.ttf") },
  // no italic face is bundled; italic text falls back to the upright face
  { src: path.join(fontDir, "Inter-Regular.ttf"), fontStyle: "italic" },
  { src: path.join(fontDir, "Inter-SemiBold.ttf"), fontWeight: 600 },
  { src: path.join(fontDir, "Inter-Bold.ttf"), fontWeight: 700 },
] });
Font.registerHyphenationCallback((w) => [w]);

export type PdfKind = "form" | "comparison" | "history" | "package";
export type PdfContext = { b: RequestBundle; company: { name_vi: string; name_en: string; tax_code: string | null; address: string | null } | null;
  printedBy: string; printedAt: Date; qrDataUrl: string | null; verifyUrl: string | null; final: boolean };

const C = { ink: "#0F172A", muted: "#64748B", line: "#CBD5E1", soft: "#F1F5F9", brand: "#047857" };
const s = StyleSheet.create({
  page: { fontFamily: "Inter", fontSize: 8.5, color: C.ink, paddingTop: 28, paddingBottom: 52, paddingHorizontal: 32 },
  row: { flexDirection: "row" },
  h1: { fontSize: 14, fontWeight: 700, textAlign: "center" },
  h1en: { fontSize: 9, textAlign: "center", color: C.muted, marginTop: 2 },
  h2: { fontSize: 9.5, fontWeight: 600, marginTop: 10, marginBottom: 4, color: C.brand },
  muted: { color: C.muted },
  table: { borderWidth: 0.5, borderColor: C.line },
  th: { backgroundColor: C.soft, fontWeight: 600, padding: 3, borderRightWidth: 0.5, borderColor: C.line, fontSize: 7.5 },
  td: { padding: 3, borderRightWidth: 0.5, borderColor: C.line },
  tr: { flexDirection: "row", borderTopWidth: 0.5, borderColor: C.line },
  kv: { flexDirection: "row", marginBottom: 2 },
  kvk: { width: 150, color: C.muted },
  watermark: { position: "absolute", top: 330, left: 40, right: 40, textAlign: "center", fontSize: 44, fontWeight: 700, color: "#DC2626", opacity: 0.12, transform: "rotate(-30deg)" },
  footer: { position: "absolute", bottom: 18, left: 32, right: 32, flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", fontSize: 6.5, color: C.muted },
});

const vnd = (v: string | number | bigint | null | undefined) => (v === null || v === undefined ? "—" : formatVnd(v, "vi", false));
const L = (vi: string, en: string) => `${vi} / ${en}`;
const CLASS: Record<string, string> = { steel: "Thép / Steel", carton: "Thùng carton / Carton", subcontract_sewing: "May gia công / Subcontract sewing", other: "Khác / Other" };
const ROUTE: Record<string, string> = { S: "S – nhóm đặc biệt / special group", A: "A – dưới 50 triệu / below 50M", B: "B – từ 50 triệu / 50M and above" };
const ACTION: Record<string, string> = { submit: "Gửi duyệt / Submitted", resubmit: "Gửi lại / Resubmitted", approve: "Phê duyệt / Approved", confirm_review: "Xác nhận kiểm tra / Review confirmed",
  return: "Trả lại / Returned", reject: "Từ chối / Rejected", complete_post_review: "Hậu kiểm / Post-review" };

function KV({ k, v }: { k: string; v: string | null | undefined }) {
  return <View style={s.kv}><Text style={s.kvk}>{k}</Text><Text style={{ flex: 1 }}>{v || "—"}</Text></View>;
}

function Cells({ widths, cells, header = false, right = [] }: { widths: number[]; cells: string[]; header?: boolean; right?: number[] }) {
  return (
    <View style={header ? s.row : s.tr} wrap={false}>
      {cells.map((c, i) => <Text key={i} style={[header ? s.th : s.td, { width: `${widths[i]}%`, textAlign: right.includes(i) ? "right" : "left" }]}>{c}</Text>)}
    </View>
  );
}

function Header({ ctx, titleVi, titleEn }: { ctx: PdfContext; titleVi: string; titleEn: string }) {
  const r = ctx.b.req;
  return (
    <View fixed={false}>
      <View style={[s.row, { justifyContent: "space-between", marginBottom: 8 }]}>
        <View style={{ maxWidth: "70%" }}>
          <Text style={{ fontWeight: 700, fontSize: 9 }}>{ctx.company?.name_vi?.toUpperCase()}</Text>
          <Text style={s.muted}>{ctx.company?.name_en}</Text>
          {ctx.company?.tax_code ? <Text style={s.muted}>MST / Tax code: {ctx.company.tax_code}</Text> : null}
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={{ fontWeight: 600 }}>{r.request_no}</Text>
          <Text style={s.muted}>{L("Phiên bản", "Revision")} {r.current_revision}</Text>
          <Text style={s.muted}>{formatDate(r.request_date ?? r.created_at, "vi")}</Text>
        </View>
      </View>
      <Text style={s.h1}>{titleVi}</Text>
      <Text style={s.h1en}>{titleEn}</Text>
    </View>
  );
}

function Footer({ ctx }: { ctx: PdfContext }) {
  return (
    <View style={s.footer} fixed>
      <View style={{ maxWidth: "75%" }}>
        <Text>{L("In bởi", "Printed by")}: {ctx.printedBy} · {formatDateTime(ctx.printedAt, "vi")} · FPI Approval System</Text>
        <Text>{L("Phê duyệt trực tuyến được ghi nhận trong hệ thống; đây không phải chữ ký số dựa trên chứng thư số.",
          "Online approvals are recorded in the system; this is not a certificate-based digital signature.")}</Text>
        {ctx.verifyUrl ? <Text>{L("Xác thực", "Verify")}: {ctx.verifyUrl}</Text> : null}
      </View>
      <View style={{ alignItems: "flex-end" }}>
        {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image has no alt */}
        {ctx.qrDataUrl ? <Image src={ctx.qrDataUrl} style={{ width: 46, height: 46 }} /> : null}
        <Text render={({ pageNumber, totalPages }) => `${pageNumber}/${totalPages}`} />
      </View>
    </View>
  );
}

function Watermark({ ctx }: { ctx: PdfContext }) {
  if (ctx.final) return null;
  return <Text style={s.watermark} fixed>{ctx.b.req.status === "draft" ? "BẢN NHÁP · DRAFT" : "CHƯA DUYỆT HOÀN TẤT · NOT FINAL"}</Text>;
}

function ApprovalBlock({ ctx }: { ctx: PdfContext }) {
  const b = ctx.b;
  const inst = b.activeInstance;
  if (!inst) return null;
  const stages = b.stages.filter((x) => x.version_id === inst.workflow_version_id && x.is_enabled).sort((a, z) => a.seq - z.seq);
  const submit = [...b.actions].reverse().find((a) => a.action === "submit" || a.action === "resubmit");
  const cols = stages.length;
  return (
    <View wrap={false}>
      <Text style={s.h2}>{L("Xác nhận phê duyệt trực tuyến", "Online approval record")}</Text>
      <View style={[s.row, s.table]}>
        {stages.map((st, i) => {
          const task = [...b.tasks].reverse().find((t) => t.instance_id === inst.id && t.stage_id === st.id && t.is_valid);
          const isSubmit = st.stage_kind === "submission";
          const done = isSubmit ? !!submit : task?.status === "approved";
          const who = isSubmit ? (one(b.req.requester) as { full_name: string } | null)?.full_name : task?.completed_by_profile?.full_name;
          const at = isSubmit ? submit?.created_at : task?.completed_at;
          return (
            <View key={st.id} style={{ width: `${100 / cols}%`, padding: 4, borderRightWidth: i < cols - 1 ? 0.5 : 0, borderColor: C.line, minHeight: 62 }}>
              <Text style={{ fontWeight: 600, fontSize: 7.5 }}>{st.name_vi}</Text>
              <Text style={[s.muted, { fontSize: 6.5 }]}>{st.name_en}</Text>
              <Text style={{ marginTop: 6, color: done ? C.brand : C.muted, fontWeight: 600 }}>{done ? (isSubmit ? "✓ Đã gửi / Submitted" : "✓ Đã duyệt / Approved") : task?.status === "pending" ? "… Đang chờ / Pending" : "—"}</Text>
              {done ? <Text>{who}</Text> : null}
              {done && at ? <Text style={s.muted}>{formatDateTime(at, "vi")}</Text> : null}
            </View>
          );
        })}
      </View>
      {inst.version?.post_review_enabled ? <Text style={[s.muted, { marginTop: 3 }]}>{L("Hậu kiểm FPI thực hiện sau khi mua/thanh toán (không phải bước duyệt trước).", "FPI post-review takes place after execution (not a pre-approval step).")}</Text> : null}
    </View>
  );
}

function PurchaseForm({ ctx }: { ctx: PdfContext }) {
  const b = ctx.b; const r = b.req; const pr = b.purchase as Record<string, string | null> | null;
  const sel = b.quotations.find((q) => q.id === pr?.selected_quotation_id);
  const W = [5, 12, 27, 18, 7, 9, 11, 11];
  return (
    <>
      <View style={{ marginTop: 10 }}>
        <KV k={L("Tiêu đề", "Title")} v={r.title} />
        <KV k={L("Người đề nghị", "Requester")} v={`${(one(r.requester) as { full_name: string } | null)?.full_name ?? ""} · ${(one(r.department) as { name_vi: string } | null)?.name_vi ?? ""}`} />
        <KV k={L("Phân loại", "Classification")} v={CLASS[r.classification]} />
        <KV k={L("Tuyến duyệt", "Approval route")} v={r.route_code ? ROUTE[r.route_code] : "—"} />
        <KV k={L("Ngày cần hàng", "Required date")} v={formatDate(pr?.required_delivery_date ?? null, "vi")} />
        <KV k={L("Nơi nhận hàng", "Delivery location")} v={pr?.delivery_location} />
        <KV k={L("Mục đích", "Purpose")} v={pr?.purpose} />
      </View>
      <Text style={s.h2}>{L("Danh sách hàng hóa", "Items")}</Text>
      <View style={s.table}>
        <Cells header widths={W} cells={["#", L("Mã", "Code"), L("Tên hàng", "Item"), L("Quy cách", "Spec."), L("ĐVT", "Unit"), L("SL", "Qty"), L("Đơn giá", "Unit price"), L("Thành tiền", "Amount")]} />
        {b.items.map((i) => {
          const qi = sel?.items.find((x) => x.pr_item_id === i.id);
          return <Cells key={i.id} widths={W} right={[5, 6, 7]} cells={[String(i.line_no), i.item_code ?? "", i.item_name, i.specification ?? "", i.unit, Number(i.quantity).toLocaleString("vi-VN"), vnd(qi?.unit_price ?? i.unit_price), vnd(qi?.subtotal ?? i.subtotal)]} />;
        })}
      </View>
      {sel ? (
        <View style={{ marginTop: 6, alignSelf: "flex-end", width: "48%" }}>
          <KV k={L("NCC đề xuất", "Selected supplier")} v={sel.supplier?.name} />
          <KV k={L("Tiền hàng", "Subtotal")} v={vnd(sel.subtotal)} />
          <KV k={L("Vận chuyển + khác", "Freight + other")} v={vnd(BigInt(sel.freight_cost) + BigInt(sel.other_cost))} />
          <KV k={`VAT ${Number(sel.vat_rate)}%`} v={vnd(sel.vat_amount)} />
          <KV k={L("Tổng thanh toán", "Total payable")} v={`${vnd(sel.total_payable)} VNĐ`} />
        </View>
      ) : null}
      <Text style={{ marginTop: 4 }}>{L("Bằng chữ", "In words")}: <Text style={{ fontStyle: "italic" }}>{vndToVietnameseWords(r.total_amount)}</Text></Text>
      <Text style={s.muted}>({vndToEnglishWords(r.total_amount)})</Text>
      {pr?.selection_reason ? <Text style={{ marginTop: 4 }}>{L("Lý do chọn NCC", "Selection reason")}: {pr.selection_reason}</Text> : null}
      {pr?.quotation_exception ? <Text style={{ marginTop: 4, color: "#B45309" }}>{L("Ngoại lệ thiếu báo giá", "Quotation exception")}: {pr.quotation_exception_reason}</Text> : null}
      <ApprovalBlock ctx={ctx} />
    </>
  );
}

function PaymentForm({ ctx }: { ctx: PdfContext }) {
  const b = ctx.b; const r = b.req; const p = b.payment as Record<string, string | null> | null;
  const related = one(p?.related as never) as { request_no: string } | null;
  const W = [6, 54, 20, 20];
  return (
    <>
      <View style={{ marginTop: 10 }}>
        <KV k={L("Tiêu đề", "Title")} v={r.title} />
        <KV k={L("Người đề nghị", "Requester")} v={`${(one(r.requester) as { full_name: string } | null)?.full_name ?? ""} · ${(one(r.department) as { name_vi: string } | null)?.name_vi ?? ""}`} />
        <KV k={L("Loại thanh toán", "Payment type")} v={p?.payment_type === "advance" ? "Tạm ứng / Advance" : "Thanh toán thường / Regular"} />
        <KV k={L("Tuyến duyệt", "Approval route")} v={r.route_code ? ROUTE[r.route_code] : "—"} />
        <KV k={L("ĐNMH liên quan", "Related purchase request")} v={related?.request_no} />
        <KV k={L("Số PO / GRN", "PO / GRN")} v={[p?.po_reference, p?.grn_reference].filter(Boolean).join(" / ")} />
        <KV k={L("Hóa đơn", "Invoice")} v={[p?.invoice_no, formatDate(p?.invoice_date ?? null, "vi")].filter((x) => x && x !== "—").join(" · ")} />
        <KV k={L("Hạn thanh toán", "Due date")} v={formatDate(p?.payment_due_date ?? null, "vi")} />
        <KV k={L("Nội dung", "Purpose")} v={p?.payment_purpose} />
        <KV k={L("Thụ hưởng", "Beneficiary")} v={p?.beneficiary_name} />
        <KV k={L("Hình thức / TK", "Method / Account")} v={[p?.payment_method === "cash" ? "Tiền mặt / Cash" : "Chuyển khoản / Bank transfer", p?.bank_account_no, p?.bank_name].filter(Boolean).join(" · ")} />
      </View>
      <Text style={s.h2}>{L("Chi tiết thanh toán", "Payment lines")}</Text>
      <View style={s.table}>
        <Cells header widths={W} cells={["#", L("Diễn giải", "Description"), L("Số tiền", "Amount"), L("Ghi chú", "Notes")]} />
        {b.paymentItems.map((i) => <Cells key={i.id} widths={W} right={[2]} cells={[String(i.line_no), i.description, vnd(i.amount), i.notes ?? ""]} />)}
        <Cells widths={W} right={[2]} cells={["", L("Tổng cộng", "Total"), vnd(r.total_amount), ""]} />
      </View>
      <Text style={{ marginTop: 4 }}>{L("Bằng chữ", "In words")}: <Text style={{ fontStyle: "italic" }}>{vndToVietnameseWords(r.total_amount)}</Text></Text>
      <Text style={s.muted}>({vndToEnglishWords(r.total_amount)})</Text>
      <ApprovalBlock ctx={ctx} />
    </>
  );
}

function Comparison({ ctx }: { ctx: PdfContext }) {
  const b = ctx.b; const qs = b.quotations; const sel = (b.purchase as Record<string, string> | null)?.selected_quotation_id;
  if (!qs.length) return <Text style={{ marginTop: 10 }}>{L("Chưa có báo giá.", "No quotations.")}</Text>;
  const first = 26; const w = (100 - first - 8) / qs.length;
  const widths = [first, 8, ...qs.map(() => w)];
  const numCols = qs.map((_, i) => i + 2);
  const row = (label: string, f: (q: (typeof qs)[number]) => string) => <Cells widths={widths} right={numCols} cells={[label, "", ...qs.map(f)]} />;
  return (
    <>
      <Text style={s.h2}>{L("Bảng so sánh báo giá", "Quotation comparison")} – {b.req.title}</Text>
      <View style={s.table}>
        <Cells header widths={widths} cells={[L("Hàng hóa", "Item"), L("SL", "Qty"), ...qs.map((q) => `${q.supplier?.name ?? ""}${q.id === sel ? " ★" : ""}`)]} />
        {b.items.map((i) => <Cells key={i.id} widths={widths} right={[1, ...numCols]} cells={[i.item_name, Number(i.quantity).toLocaleString("vi-VN"), ...qs.map((q) => vnd(q.items.find((x) => x.pr_item_id === i.id)?.subtotal ?? null))]} />)}
        {row(L("Tiền hàng", "Subtotal"), (q) => vnd(q.subtotal))}
        {row(L("Vận chuyển", "Freight"), (q) => vnd(q.freight_cost))}
        {row(L("Chi phí khác", "Other"), (q) => vnd(q.other_cost))}
        {row("VAT", (q) => `${vnd(q.vat_amount)} (${Number(q.vat_rate)}%)`)}
        {row(L("Tổng thanh toán", "Total payable"), (q) => vnd(q.total_payable))}
        {row(L("Giao hàng", "Lead time"), (q) => q.delivery_lead_time ?? "")}
        {row(L("Thanh toán", "Payment terms"), (q) => q.payment_terms ?? "")}
        {row(L("Bảo hành", "Warranty"), (q) => q.warranty ?? "")}
        {row(L("Tương đương", "Comparable"), (q) => (q.is_comparable ? "✓" : "✗"))}
      </View>
      <Text style={[s.muted, { marginTop: 4 }]}>★ {L("NCC được người đề nghị xác nhận", "Supplier confirmed by the requester")}{(b.purchase as Record<string, string> | null)?.selection_reason ? ` – ${(b.purchase as Record<string, string>).selection_reason}` : ""}</Text>
    </>
  );
}

function History({ ctx }: { ctx: PdfContext }) {
  const b = ctx.b; const W = [17, 22, 26, 10, 25];
  const stageName = (id: string | null) => b.stages.find((x) => x.id === id)?.name_vi ?? "";
  return (
    <>
      <Text style={s.h2}>{L("Lịch sử phê duyệt", "Approval history")}</Text>
      <View style={s.table}>
        <Cells header widths={W} cells={[L("Thời gian", "Time"), L("Người thực hiện", "Actor"), L("Hành động / Bước", "Action / Stage"), L("P.bản", "Rev."), L("Ý kiến", "Comment")]} />
        {b.actions.map((a) => <Cells key={a.id} widths={W} cells={[formatDateTime(a.created_at, "vi"), a.actor?.full_name ?? "", `${ACTION[a.action] ?? a.action}${a.stage_id ? ` · ${stageName(a.stage_id)}` : ""}`, String(a.revision_no), a.comment ?? ""]} />)}
      </View>
      {b.tasks.some((t) => !t.is_valid) ? <Text style={[s.muted, { marginTop: 4 }]}>{L("Một số phê duyệt cũ đã hết hiệu lực do yêu cầu bị trả lại/sửa đổi (lịch sử vẫn được lưu).", "Some earlier approvals were invalidated after a return/revision (history is preserved).")}</Text> : null}
      <Text style={s.h2}>{L("Danh mục tài liệu đính kèm", "Attached documents")}</Text>
      <View style={s.table}>
        <Cells header widths={[34, 18, 8, 10, 30]} cells={[L("Tên file", "File"), L("Loại", "Category"), "v", L("Dung lượng", "Size"), "SHA-256"]} />
        {b.documents.filter((d) => !d.is_removed).flatMap((d) => d.versions.filter((v) => v.status === "active").map((v) =>
          <Cells key={v.id} widths={[34, 18, 8, 10, 30]} right={[3]} cells={[v.original_filename, d.category, String(v.version_no), formatFileSize(v.file_size), v.sha256.slice(0, 32) + "…"]} />))}
      </View>
    </>
  );
}

export function RequestPdf({ ctx, kind }: { ctx: PdfContext; kind: PdfKind }) {
  const isPurchase = ctx.b.req.request_type === "purchase";
  const title = isPurchase ? ["ĐỀ NGHỊ MUA HÀNG", "PURCHASE REQUEST"] : ["ĐỀ NGHỊ THANH TOÁN", "PAYMENT REQUEST"];
  const pages: PdfKind[] = kind === "package" ? (isPurchase ? ["form", "comparison", "history"] : ["form", "history"]) : [kind];
  return (
    <Document title={`${ctx.b.req.request_no} – ${kind}`} author="FPI Approval System" creator="FPI Approval System" producer="FPI Approval System">
      {pages.map((k) => (
        <Page key={k} size="A4" orientation={k === "comparison" && ctx.b.quotations.length > 3 ? "landscape" : "portrait"} style={s.page}>
          <Watermark ctx={ctx} />
          <Header ctx={ctx} titleVi={k === "comparison" ? "BẢNG SO SÁNH BÁO GIÁ" : k === "history" ? "LỊCH SỬ PHÊ DUYỆT" : title[0]}
            titleEn={k === "comparison" ? "QUOTATION COMPARISON" : k === "history" ? "APPROVAL HISTORY" : title[1]} />
          {k === "form" ? (isPurchase ? <PurchaseForm ctx={ctx} /> : <PaymentForm ctx={ctx} />) : k === "comparison" ? <Comparison ctx={ctx} /> : <History ctx={ctx} />}
          <Footer ctx={ctx} />
        </Page>
      ))}
    </Document>
  );
}
