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
const ACTION: Record<string, string> = { submit: "Gửi duyệt / Submitted", resubmit: "Gửi lại / Resubmitted", approve: "Phê duyệt / Approved", confirm_review: "Xác nhận kiểm tra / Review confirmed",
  return: "Trả lại / Returned", reject: "Từ chối / Rejected", complete_post_review: "Hậu kiểm / Post-review" };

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

/** Small revision line above the template header (the template itself has no such field). */
function FormMeta({ ctx }: { ctx: PdfContext }) {
  return <Text style={[s.muted, { textAlign: "right", fontSize: 7 }]}>{L("Phiên bản", "Revision")} {ctx.b.req.current_revision}</Text>;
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

/* ---------- Form layout that mirrors the ĐNMH / ĐNTT Excel templates (sheet 2) ---------- */
const g = StyleSheet.create({
  box: { borderWidth: 0.6, borderColor: "#475569" },
  sec: { fontSize: 9, fontWeight: 700, marginTop: 9, marginBottom: 3 },
  line: { flexDirection: "row", borderTopWidth: 0.6, borderColor: "#475569" },
  lab: { padding: 3, fontWeight: 600, fontSize: 7.5, borderRightWidth: 0.6, borderColor: "#475569", backgroundColor: "#F8FAFC" },
  val: { padding: 3, borderRightWidth: 0.6, borderColor: "#475569" },
  th: { padding: 3, fontWeight: 700, fontSize: 7.2, textAlign: "center", borderRightWidth: 0.6, borderColor: "#475569", backgroundColor: "#E2E8F0" },
});
const B = (vi: string, en: string) => `${vi}\n${en}`;

/** One bordered row of label/value pairs; widths in % add up to 100. */
function Line({ first, cells }: { first?: boolean; cells: { w: number; t: string; label?: boolean; right?: boolean; bold?: boolean; italic?: boolean }[] }) {
  return (
    <View style={first ? s.row : g.line} wrap={false}>
      {cells.map((c, i) => (
        <Text key={i} style={[c.label ? g.lab : g.val, { width: `${c.w}%`, textAlign: c.right ? "right" : "left" },
          c.bold ? { fontWeight: 700 } : {}, c.italic ? { fontStyle: "italic" } : {}, i === cells.length - 1 ? { borderRightWidth: 0 } : {}]}>{c.t}</Text>
      ))}
    </View>
  );
}
function HeadRow({ widths, cells }: { widths: number[]; cells: string[] }) {
  return (
    <View style={s.row} wrap={false}>
      {cells.map((c, i) => <Text key={i} style={[g.th, { width: `${widths[i]}%` }, i === cells.length - 1 ? { borderRightWidth: 0 } : {}]}>{c}</Text>)}
    </View>
  );
}

/** Company header and form title, laid out as on the Excel form. */
function FormHeader({ ctx, vi, en }: { ctx: PdfContext; vi: string; en: string }) {
  return (
    <View style={{ alignItems: "center", marginBottom: 6 }}>
      <Text style={{ fontWeight: 700, fontSize: 10, textAlign: "center" }}>{(ctx.company?.name_vi ?? "").toUpperCase()}</Text>
      <Text style={{ fontWeight: 600, fontSize: 8.5, textAlign: "center" }}>{(ctx.company?.name_en ?? "").toUpperCase()}</Text>
      <Text style={{ fontSize: 8, marginTop: 1 }}>----- o O o -----</Text>
      <Text style={{ fontWeight: 700, fontSize: 13, marginTop: 6 }}>{vi}</Text>
      <Text style={{ fontWeight: 600, fontSize: 9 }}>{en}</Text>
    </View>
  );
}

const CLS_FORM: Record<string, string> = { steel: "Thép / Steel", carton: "Thùng / Carton", subcontract_sewing: "May gia công / Subcontract sewing", other: "Khác / Other" };

/**
 * The sign-off block of the template: one column per workflow stage (requester first), plus the FPI
 * post-review column when the route has one. Online approvals show who approved and when; there is no
 * handwritten signature.
 */
function SignOff({ ctx }: { ctx: PdfContext }) {
  const b = ctx.b;
  const inst = b.activeInstance;
  if (!inst) {
    return <Text style={[s.muted, { marginTop: 4 }]}>{L("Luồng phê duyệt được xác định khi gửi duyệt.", "The approval route is set on submission.")}</Text>;
  }
  const stages = b.stages.filter((x) => x.version_id === inst.workflow_version_id && x.is_enabled).sort((a, z) => a.seq - z.seq);
  const submit = [...b.actions].reverse().find((a) => a.action === "submit" || a.action === "resubmit");
  type Col = { vi: string; en: string; state: string; who?: string | null; at?: string | null; done: boolean };
  const cols: Col[] = stages.map((st) => {
    const task = [...b.tasks].reverse().find((t) => t.instance_id === inst.id && t.stage_id === st.id && t.is_valid);
    const isSubmit = st.stage_kind === "submission";
    const done = isSubmit ? !!submit : task?.status === "approved";
    return {
      vi: st.name_vi, en: st.name_en, done,
      state: done ? (isSubmit ? "Đã gửi / Submitted" : "Đã duyệt / Approved") : task?.status === "pending" ? "Đang chờ / Pending" : "",
      who: done ? (isSubmit ? (one(b.req.requester) as { full_name: string } | null)?.full_name : task?.completed_by_profile?.full_name) : null,
      at: done ? (isSubmit ? submit?.created_at : task?.completed_at) : null,
    };
  });
  if (inst.version?.post_review_enabled) {
    const pr = b.postReviews[0];
    const done = !!pr && pr.status !== "pending";
    cols.push({ vi: "FPI hậu kiểm", en: "FPI post review", done,
      state: done ? (pr.status === "ok" ? "Đạt / OK" : "Ngoại lệ / Exception") : pr ? "Chờ hậu kiểm / Pending" : "",
      who: done ? pr.reviewer?.full_name : null, at: done ? pr.reviewed_at : null });
  }
  const w = 100 / cols.length;
  return (
    <View style={[g.box, { marginTop: 4 }]} wrap={false}>
      <HeadRow widths={cols.map(() => w)} cells={cols.map((c) => B(c.vi, c.en))} />
      <View style={g.line}>
        {cols.map((c, i) => (
          <View key={i} style={[g.val, { width: `${w}%`, minHeight: 48, alignItems: "center", justifyContent: "center" }, i === cols.length - 1 ? { borderRightWidth: 0 } : {}]}>
            <Text style={{ fontSize: 6.5, color: C.muted }}>Ký / Sign-off</Text>
            {c.state ? <Text style={{ marginTop: 3, fontWeight: 700, color: c.done ? C.brand : C.muted, textAlign: "center" }}>{c.done ? "✓ " : ""}{c.state}</Text> : null}
            {c.who ? <Text style={{ textAlign: "center" }}>{c.who}</Text> : null}
          </View>
        ))}
      </View>
      <View style={g.line}>
        {cols.map((c, i) => (
          <Text key={i} style={[g.val, { width: `${w}%`, fontSize: 7 }, i === cols.length - 1 ? { borderRightWidth: 0 } : {}]}>
            Ngày / Date: {c.at ? formatDateTime(c.at, "vi") : "____/____/______"}
          </Text>
        ))}
      </View>
    </View>
  );
}

function PurchaseForm({ ctx }: { ctx: PdfContext }) {
  const b = ctx.b; const r = b.req; const pr = b.purchase as Record<string, string | null> | null;
  const sel = b.quotations.find((q) => q.id === pr?.selected_quotation_id);
  const requester = (one(r.requester) as { full_name: string } | null)?.full_name ?? "";
  const dept = one(r.department) as { name_vi: string; name_en: string } | null;
  const W = [6, 16, 34, 8, 10, 12, 14];
  // quotation comparison block (template shows suppliers 1–3)
  const qs = b.quotations.slice(0, 3);
  const qcols = [0, 1, 2].map((i) => qs[i]);
  const qw = (100 - 28) / 3;
  const qrow = (label: string, f: (q: (typeof qs)[number]) => string, opt: { right?: boolean } = {}) => (
    <Line cells={[{ w: 28, t: label, label: true }, ...qcols.map((q) => ({ w: qw, t: q ? f(q) : "", right: opt.right }))]} />
  );
  const selIdx = sel ? b.quotations.indexOf(sel) : -1;
  return (
    <>
      <FormHeader ctx={ctx} vi="PHIẾU ĐỀ NGHỊ MUA HÀNG HÓA DỊCH VỤ" en="PURCHASE REQUEST FORM" />

      <Text style={g.sec}>1. Thông tin đề nghị / Request details</Text>
      <View style={g.box}>
        <Line first cells={[{ w: 20, t: B("Ngày đề nghị:", "Request date"), label: true }, { w: 30, t: formatDate(r.request_date ?? r.created_at, "vi") },
          { w: 20, t: B("Số ĐNMH:", "Request No.:"), label: true }, { w: 30, t: r.request_no, bold: true }]} />
        <Line cells={[{ w: 20, t: "Người đề nghị / Requested by:", label: true }, { w: 30, t: requester },
          { w: 20, t: "Bộ phận / Department:", label: true }, { w: 30, t: dept ? `${dept.name_vi} / ${dept.name_en}` : "" }]} />
        <Line cells={[{ w: 20, t: B("Ngày cần có hàng:", "Required delivery date"), label: true }, { w: 30, t: formatDate(pr?.required_delivery_date ?? null, "vi") },
          { w: 20, t: B("Địa điểm nhận hàng:", "Delivery location"), label: true }, { w: 30, t: pr?.delivery_location ?? "" }]} />
        <Line cells={[{ w: 20, t: "Lý do mua / Reason for purchase:", label: true }, { w: 80, t: [r.title, pr?.purpose].filter(Boolean).join("\n") }]} />
      </View>

      <Text style={g.sec}>2. Chi tiết mua hàng hóa, dịch vụ / Details of Goods and Services Purchased</Text>
      <View style={g.box}>
        <HeadRow widths={W} cells={[B("STT", "No"), B("Mã hàng hóa vật tư", "Material Code"), B("Tên hàng hóa vật tư dịch vụ", "Material Description"), B("ĐVT", "Unit"),
          B("Số lượng", "Quantity"), B("Đơn giá", "Unit price"), B("Thành tiền", "Amount")]} />
        {b.items.map((i) => (
          <Line key={i.id} cells={[{ w: W[0], t: String(i.line_no) }, { w: W[1], t: i.item_code ?? "" },
            { w: W[2], t: [i.item_name, i.specification].filter(Boolean).join(" – ") }, { w: W[3], t: i.unit },
            { w: W[4], t: Number(i.quantity).toLocaleString("vi-VN"), right: true }, { w: W[5], t: vnd(i.unit_price), right: true }, { w: W[6], t: vnd(i.subtotal), right: true }]} />
        ))}
        <Line cells={[{ w: W[0] + W[1] + W[2] + W[3] + W[4] + W[5], t: "Tổng cộng / Total", label: true }, { w: W[6], t: vnd(b.items.reduce((a, i) => a + BigInt(i.subtotal ?? 0), BigInt(0))), right: true, bold: true }]} />
      </View>

      <Text style={g.sec}>3. So sánh báo giá / Quotation comparison</Text>
      <View style={g.box}>
        <HeadRow widths={[28, qw, qw, qw]} cells={["Tiêu chí / Criteria", B("Nhà cung cấp 1", "Supplier 1"), B("Nhà cung cấp 2", "Supplier 2"), B("Nhà cung cấp 3", "Supplier 3")]} />
        {qrow(B("Tên nhà cung cấp", "Supplier name"), (q) => q.supplier?.name ?? "")}
        {qrow(B("Tổng thanh toán (VND)", "Total payable"), (q) => vnd(q.total_payable), { right: true })}
        {qrow(B("Ngày dự kiến giao", "Expected delivery date"), (q) => q.delivery_lead_time ?? "")}
        {qrow(B("Ghi chú", "Note"), (q) => [q.payment_terms ? `TT: ${q.payment_terms}` : "", q.notes ?? ""].filter(Boolean).join("\n"))}
        <Line cells={[{ w: 100, t: "So sánh tối thiểu 2 báo giá dưới 50 triệu hoặc 3 báo giá từ 50 triệu.\nCompare at least 2 quotes below VND 50m or 3 quotes from VND 50m.", italic: true }]} />
        <Line cells={[{ w: 28, t: B("Nhà cung cấp đề xuất", "Recommended supplier"), label: true },
          { w: 72, t: sel ? `Nhà cung cấp ${selIdx + 1} / Supplier ${selIdx + 1}: ${sel.supplier?.name ?? ""}` : "" }]} />
        <Line cells={[{ w: 28, t: "Lý do lựa chọn / Reason for selection", label: true }, { w: 72, t: pr?.selection_reason ?? "" }]} />
        <Line cells={[{ w: 28, t: "Tổng tiền báo giá / Proposed total", label: true }, { w: 72, t: sel ? `${vnd(sel.total_payable)} VNĐ` : "", bold: true }]} />
        <Line cells={[{ w: 28, t: B("Bằng chữ", "In words"), label: true }, { w: 72, t: `${vndToVietnameseWords(r.total_amount)}\n(${vndToEnglishWords(r.total_amount)})`, italic: true }]} />
        {b.quotations.length > 3 ? <Line cells={[{ w: 100, t: L(`Còn ${b.quotations.length - 3} báo giá khác: xem bảng so sánh báo giá đầy đủ.`, `${b.quotations.length - 3} more quotation(s): see the full comparison.`) }]} /> : null}
        {pr?.quotation_exception ? <Line cells={[{ w: 28, t: L("Ngoại lệ thiếu báo giá", "Quotation exception"), label: true }, { w: 72, t: pr.quotation_exception_reason ?? "" }]} /> : null}
      </View>

      <Text style={g.sec}>4. Ký xác nhận, phê duyệt và hậu kiểm / Signature, approval and post-review</Text>
      <View style={g.box}>
        <Line first cells={[{ w: 28, t: B("Phân loại hàng hóa dịch vụ", "Classification of Goods and Services"), label: true }, { w: 72, t: CLS_FORM[r.classification] ?? r.classification }]} />
        <Line cells={[{ w: 28, t: B("Luồng phê duyệt", "Approval workflow"), label: true }, { w: 72, t: r.route_code ?? "", bold: true }]} />
      </View>
      <SignOff ctx={ctx} />
    </>
  );
}

function PaymentForm({ ctx }: { ctx: PdfContext }) {
  const b = ctx.b; const r = b.req; const p = b.payment as Record<string, string | null> | null;
  const related = one(p?.related as never) as { request_no: string } | null;
  const requester = (one(r.requester) as { full_name: string } | null)?.full_name ?? "";
  const dept = one(r.department) as { name_vi: string; name_en: string } | null;
  const W = [8, 52, 20, 20];
  const docs = b.documents.filter((d) => !d.is_removed).flatMap((d) => d.versions.filter((v) => v.status === "active").map((v) => v.original_filename));
  const method = p?.payment_method === "cash" ? "Tiền mặt / Cash" : "Chuyển khoản / Bank transfer";
  return (
    <>
      <FormHeader ctx={ctx} vi="ĐỀ NGHỊ THANH TOÁN" en="PAYMENT REQUEST FORM" />

      <Text style={g.sec}>1. Thông tin đề nghị / Request details</Text>
      <View style={g.box}>
        <Line first cells={[{ w: 20, t: "Người đề nghị / Requested by:", label: true }, { w: 30, t: requester },
          { w: 20, t: B("Số ĐNTT:", "Request No.:"), label: true }, { w: 30, t: r.request_no, bold: true }]} />
        <Line cells={[{ w: 20, t: "Ngày đề nghị / Request date:", label: true }, { w: 30, t: formatDate(r.request_date ?? r.created_at, "vi") },
          { w: 20, t: "Bộ phận / Department:", label: true }, { w: 30, t: dept ? `${dept.name_vi} / ${dept.name_en}` : "" }]} />
        <Line cells={[{ w: 20, t: "Số đơn đặt hàng / PO No.:", label: true },
          { w: 80, t: [p?.po_reference, related ? `ĐNMH: ${related.request_no}` : "", p?.invoice_no ? `HĐ / Invoice: ${p.invoice_no}${p?.invoice_date ? ` (${formatDate(p.invoice_date, "vi")})` : ""}` : ""].filter(Boolean).join(" · ") }]} />
        <Line cells={[{ w: 20, t: B("Lý do thanh toán /", "Payment purpose:"), label: true },
          { w: 80, t: [r.title, p?.payment_purpose, p?.payment_type === "advance" ? "Tạm ứng / Advance" : ""].filter(Boolean).join("\n") }]} />
      </View>

      <Text style={g.sec}>2. Chi tiết thanh toán / Payment details</Text>
      <View style={g.box}>
        <HeadRow widths={W} cells={[B("STT", "No."), B("Tên hàng hóa dịch vụ", "Item description"), B("Số tiền", "Amount (VND)"), B("Ghi chú", "Notes")]} />
        {b.paymentItems.map((i) => (
          <Line key={i.id} cells={[{ w: W[0], t: String(i.line_no) }, { w: W[1], t: i.description }, { w: W[2], t: vnd(i.amount), right: true }, { w: W[3], t: i.notes ?? "" }]} />
        ))}
        <Line cells={[{ w: W[0] + W[1], t: "Tổng tiền bằng số / Total amount in figures", label: true }, { w: W[2], t: vnd(r.total_amount), right: true, bold: true }, { w: W[3], t: "" }]} />
        <Line cells={[{ w: 25, t: B("Tổng tiền bằng chữ:", "Total amount in words"), label: true }, { w: 75, t: `${vndToVietnameseWords(r.total_amount)}\n(${vndToEnglishWords(r.total_amount)})`, italic: true }]} />
        <Line cells={[{ w: 25, t: B("Chứng từ kèm theo:", "Supporting documents"), label: true }, { w: 75, t: docs.length ? docs.join("; ") : "" }]} />
        <Line cells={[{ w: 25, t: B("Hình thức thanh toán:", "Payment method"), label: true },
          { w: 75, t: [method, p?.beneficiary_name, p?.bank_account_no, p?.bank_name, p?.payment_due_date ? `Hạn / Due: ${formatDate(p.payment_due_date, "vi")}` : ""].filter(Boolean).join(" · ") }]} />
      </View>

      <Text style={g.sec}>3. Phê duyệt và hậu kiểm / Approval and post-review</Text>
      <View style={g.box}>
        <Line first cells={[{ w: 28, t: B("Phân loại hàng hóa dịch vụ", "Classification of Goods and Services"), label: true }, { w: 72, t: CLS_FORM[r.classification] ?? r.classification }]} />
        <Line cells={[{ w: 28, t: B("Số tiền đề nghị", "Requested amount"), label: true }, { w: 72, t: `${vnd(r.total_amount)} VNĐ`, bold: true }]} />
        <Line cells={[{ w: 28, t: B("Luồng phê duyệt", "Approval workflow"), label: true }, { w: 72, t: r.route_code ?? "", bold: true }]} />
      </View>
      <SignOff ctx={ctx} />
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
          {k === "form" ? <FormMeta ctx={ctx} /> : <Header ctx={ctx} titleVi={k === "comparison" ? "BẢNG SO SÁNH BÁO GIÁ" : k === "history" ? "LỊCH SỬ PHÊ DUYỆT" : title[0]}
            titleEn={k === "comparison" ? "QUOTATION COMPARISON" : k === "history" ? "APPROVAL HISTORY" : title[1]} />}
          {k === "form" ? (isPurchase ? <PurchaseForm ctx={ctx} /> : <PaymentForm ctx={ctx} />) : k === "comparison" ? <Comparison ctx={ctx} /> : <History ctx={ctx} />}
          <Footer ctx={ctx} />
        </Page>
      ))}
    </Document>
  );
}
