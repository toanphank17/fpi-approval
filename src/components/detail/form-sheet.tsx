import type { ReactNode } from "react";
import type { RequestBundle } from "@/server/request-bundle";
import { one } from "@/server/queries";
import { formatVnd } from "@/lib/domain/money";
import { formatDate, formatDateTime } from "@/lib/domain/format";
import { vndToEnglishWords, vndToVietnameseWords } from "@/lib/domain/vnd-words";
import { isSigned, SIGN_STATE, signOffColumns } from "@/server/sign-off";
import { cn } from "@/lib/utils";

/*
 * The request shown as the paper form (sheet 2 of the ĐNMH / ĐNTT Excel templates), in the same layout as the PDF.
 * Labels are bilingual exactly as on the template, whatever the interface language.
 */

type Company = { name_vi: string; name_en: string } | null | undefined;
const vnd = (v: string | number | bigint | null | undefined) => (v === null || v === undefined || v === "" ? "" : formatVnd(v, "vi", false));
const CLS: Record<string, string> = { steel: "Thép / Steel", carton: "Thùng / Carton", subcontract_sewing: "May gia công / Subcontract sewing", other: "Khác / Other" };

function Lbl({ vi, en, className, colSpan }: { vi: string; en?: string; className?: string; colSpan?: number }) {
  return (
    <th scope="row" colSpan={colSpan} className={cn("break-words border border-slate-400 bg-slate-50 px-1.5 py-1 text-left align-top text-xs font-semibold", className)}>
      {vi}{en ? <span className="block font-normal text-slate-600">{en}</span> : null}
    </th>
  );
}
function Val({ children, className, colSpan }: { children?: ReactNode; className?: string; colSpan?: number }) {
  return <td colSpan={colSpan} className={cn("break-words border border-slate-400 px-1.5 py-1 align-top text-[13px]", className)}>{children}</td>;
}
function Head({ vi, en, className }: { vi: string; en?: string; className?: string }) {
  return <th scope="col" className={cn("break-words border border-slate-400 bg-slate-200 px-1 py-1 text-center text-[11px] font-bold leading-tight", className)}>{vi}{en ? <span className="block font-semibold">{en}</span> : null}</th>;
}
function Section({ children }: { children: ReactNode }) {
  return <h3 className="mt-5 mb-1.5 text-sm font-bold">{children}</h3>;
}
function Words({ amount }: { amount: string }) {
  return <span className="italic">{vndToVietnameseWords(amount)}<span className="block text-slate-600">({vndToEnglishWords(amount)})</span></span>;
}

function FormHeader({ company, vi, en }: { company: Company; vi: string; en: string }) {
  return (
    <div className="text-center">
      <p className="text-sm font-bold uppercase">{company?.name_vi}</p>
      <p className="text-xs font-semibold uppercase">{company?.name_en}</p>
      <p className="text-xs">----- o O o -----</p>
      <p className="mt-3 text-lg font-bold">{vi}</p>
      <p className="text-sm font-semibold">{en}</p>
    </div>
  );
}

function SignOff({ b }: { b: RequestBundle }) {
  const cols = signOffColumns(b);
  if (!cols) return <p className="mt-2 text-sm text-slate-600">Luồng phê duyệt được xác định khi gửi duyệt. / The approval route is set on submission.</p>;
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full table-fixed border-collapse">
        <thead><tr>{cols.map((c, i) => <Head key={i} vi={c.vi} en={c.en} />)}</tr></thead>
        <tbody>
          <tr>
            {cols.map((c, i) => (
              <td key={i} className="h-20 break-words border border-slate-400 px-1 py-1 text-center align-middle text-xs">
                <span className="block text-[11px] text-slate-500">Ký / Sign-off</span>
                {SIGN_STATE[c.state] ? <span className={cn("block font-semibold", isSigned(c.state) ? "text-emerald-700" : "text-slate-500")}>{isSigned(c.state) ? "✓ " : ""}{SIGN_STATE[c.state]}</span> : null}
                {c.who ? <span className="block">{c.who}</span> : null}
              </td>
            ))}
          </tr>
          <tr>{cols.map((c, i) => <td key={i} className="border border-slate-400 px-1 py-1 text-[11px]">Ngày / Date: {c.at ? formatDateTime(c.at, "vi") : "___/___/______"}</td>)}</tr>
        </tbody>
      </table>
    </div>
  );
}

function Sheet({ children }: { children: ReactNode }) {
  return <div className="rounded-md border border-border bg-white p-3 text-slate-900 shadow-sm sm:p-5">{children}</div>;
}

export function PurchaseFormSheet({ b, company }: { b: RequestBundle; company: Company }) {
  const r = b.req; const pr = b.purchase as Record<string, string | null> | null;
  const sel = b.quotations.find((q) => q.id === pr?.selected_quotation_id);
  const selIdx = sel ? b.quotations.indexOf(sel) : -1;
  const requester = (one(r.requester) as { full_name: string } | null)?.full_name ?? "";
  const dept = one(r.department) as { name_vi: string; name_en: string } | null;
  const qs = [0, 1, 2].map((i) => b.quotations[i]);
  const itemsTotal = b.items.reduce((a, i) => a + BigInt(i.subtotal ?? 0), BigInt(0));
  return (
    <Sheet>
      <FormHeader company={company} vi="PHIẾU ĐỀ NGHỊ MUA HÀNG HÓA DỊCH VỤ" en="PURCHASE REQUEST FORM" />

      <Section>1. Thông tin đề nghị / Request details</Section>
      <table className="w-full table-fixed border-collapse"><colgroup><col className="w-[22%]" /><col className="w-[28%]" /><col className="w-[20%]" /><col className="w-[30%]" /></colgroup><tbody>
        <tr><Lbl vi="Ngày đề nghị:" en="Request date" /><Val>{formatDate(r.request_date ?? r.created_at, "vi")}</Val><Lbl vi="Số ĐNMH:" en="Request No.:" /><Val className="font-bold">{r.request_no}</Val></tr>
        <tr><Lbl vi="Người đề nghị /" en="Requested by:" /><Val>{requester}</Val><Lbl vi="Bộ phận /" en="Department:" /><Val>{dept ? `${dept.name_vi} / ${dept.name_en}` : ""}</Val></tr>
        <tr><Lbl vi="Ngày cần có hàng:" en="Required delivery date" /><Val>{formatDate(pr?.required_delivery_date ?? null, "vi")}</Val><Lbl vi="Địa điểm nhận hàng:" en="Delivery location" /><Val>{pr?.delivery_location}</Val></tr>
        <tr><Lbl vi="Lý do mua /" en="Reason for purchase:" /><Val colSpan={3} className="whitespace-pre-line">{[r.title, pr?.purpose].filter(Boolean).join("\n")}</Val></tr>
      </tbody></table>

      <Section>2. Chi tiết mua hàng hóa, dịch vụ / Details of Goods and Services Purchased</Section>
      <div className="overflow-x-auto">
        <table className="w-full table-fixed border-collapse">
          <colgroup><col className="w-[7%]" /><col className="w-[15%]" /><col className="w-[32%]" /><col className="w-[8%]" /><col className="w-[11%]" /><col className="w-[12%]" /><col className="w-[15%]" /></colgroup>
          <thead><tr>
            <Head vi="STT" en="No" /><Head vi="Mã hàng hóa vật tư" en="Material Code" /><Head vi="Tên hàng hóa vật tư dịch vụ" en="Material Description" />
            <Head vi="ĐVT" en="Unit" /><Head vi="Số lượng" en="Quantity" /><Head vi="Đơn giá" en="Unit price" /><Head vi="Thành tiền" en="Amount" />
          </tr></thead>
          <tbody>
            {b.items.map((i) => (
              <tr key={i.id}>
                <Val className="text-center">{i.line_no}</Val><Val>{i.item_code}</Val><Val>{[i.item_name, i.specification].filter(Boolean).join(" – ")}</Val><Val>{i.unit}</Val>
                <Val className="text-right tabular-nums">{Number(i.quantity).toLocaleString("vi-VN")}</Val><Val className="text-right tabular-nums">{vnd(i.unit_price)}</Val><Val className="text-right tabular-nums">{vnd(i.subtotal)}</Val>
              </tr>
            ))}
            <tr><Lbl vi="Tổng cộng / Total" colSpan={6} /><Val className="text-right font-bold tabular-nums">{vnd(itemsTotal)}</Val></tr>
          </tbody>
        </table>
      </div>

      <Section>3. So sánh báo giá / Quotation comparison</Section>
      <div className="overflow-x-auto">
        <table className="w-full table-fixed border-collapse">
          <colgroup><col className="w-[22%]" /><col className="w-[26%]" /><col className="w-[26%]" /><col className="w-[26%]" /></colgroup>
          <thead><tr><Head vi="Tiêu chí / Criteria" /><Head vi="Nhà cung cấp 1" en="Supplier 1" /><Head vi="Nhà cung cấp 2" en="Supplier 2" /><Head vi="Nhà cung cấp 3" en="Supplier 3" /></tr></thead>
          <tbody>
            <tr><Lbl vi="Tên nhà cung cấp" en="Supplier name" />{qs.map((q, i) => <Val key={i}>{q?.supplier?.name}</Val>)}</tr>
            <tr><Lbl vi="Tổng thanh toán (VND)" en="Total payable" />{qs.map((q, i) => <Val key={i} className="text-right tabular-nums">{q ? vnd(q.total_payable) : ""}</Val>)}</tr>
            <tr><Lbl vi="Ngày dự kiến giao" en="Expected delivery date" />{qs.map((q, i) => <Val key={i}>{q?.delivery_lead_time}</Val>)}</tr>
            <tr><Lbl vi="Ghi chú" en="Note" />{qs.map((q, i) => <Val key={i} className="whitespace-pre-line">{q ? [q.payment_terms ? `TT: ${q.payment_terms}` : "", q.notes ?? ""].filter(Boolean).join("\n") : ""}</Val>)}</tr>
            <tr><Val colSpan={4} className="text-xs italic">So sánh tối thiểu 2 báo giá dưới 50 triệu hoặc 3 báo giá từ 50 triệu.<br />Compare at least 2 quotes below VND 50m or 3 quotes from VND 50m.</Val></tr>
            <tr><Lbl vi="Nhà cung cấp đề xuất" en="Recommended supplier" /><Val colSpan={3}>{sel ? `Nhà cung cấp ${selIdx + 1} / Supplier ${selIdx + 1}: ${sel.supplier?.name ?? ""}` : ""}</Val></tr>
            <tr><Lbl vi="Lý do lựa chọn /" en="Reason for selection" /><Val colSpan={3}>{pr?.selection_reason}</Val></tr>
            <tr><Lbl vi="Tổng tiền báo giá /" en="Proposed total" /><Val colSpan={3} className="font-bold">{sel ? `${vnd(sel.total_payable)} VNĐ` : ""}</Val></tr>
            <tr><Lbl vi="Bằng chữ" en="In words" /><Val colSpan={3}><Words amount={r.total_amount} /></Val></tr>
            {b.quotations.length > 3 ? <tr><Val colSpan={4} className="text-xs">Còn {b.quotations.length - 3} báo giá khác / {b.quotations.length - 3} more quotation(s): xem bảng so sánh đầy đủ bên dưới / see the full comparison below.</Val></tr> : null}
            {pr?.quotation_exception ? <tr><Lbl vi="Ngoại lệ thiếu báo giá" en="Quotation exception" /><Val colSpan={3} className="text-amber-800">{pr.quotation_exception_reason}</Val></tr> : null}
          </tbody>
        </table>
      </div>

      <Section>4. Ký xác nhận, phê duyệt và hậu kiểm / Signature, approval and post-review</Section>
      <table className="w-full table-fixed border-collapse"><colgroup><col className="w-[22%]" /><col className="w-[28%]" /><col className="w-[20%]" /><col className="w-[30%]" /></colgroup><tbody>
        <tr><Lbl vi="Phân loại hàng hóa dịch vụ" en="Classification of Goods and Services" /><Val colSpan={3}>{CLS[r.classification] ?? r.classification}</Val></tr>
        <tr><Lbl vi="Luồng phê duyệt" en="Approval workflow" /><Val colSpan={3} className="font-bold">{r.route_code}</Val></tr>
      </tbody></table>
      <SignOff b={b} />
    </Sheet>
  );
}

export function PaymentFormSheet({ b, company }: { b: RequestBundle; company: Company }) {
  const r = b.req; const p = b.payment as Record<string, string | null> | null;
  const related = one(p?.related as never) as { request_no: string } | null;
  const requester = (one(r.requester) as { full_name: string } | null)?.full_name ?? "";
  const dept = one(r.department) as { name_vi: string; name_en: string } | null;
  const docs = b.documents.filter((d) => !d.is_removed).flatMap((d) => d.versions.filter((v) => v.status === "active").map((v) => v.original_filename));
  const method = p?.payment_method === "cash" ? "Tiền mặt / Cash" : "Chuyển khoản / Bank transfer";
  return (
    <Sheet>
      <FormHeader company={company} vi="ĐỀ NGHỊ THANH TOÁN" en="PAYMENT REQUEST FORM" />

      <Section>1. Thông tin đề nghị / Request details</Section>
      <table className="w-full table-fixed border-collapse"><colgroup><col className="w-[22%]" /><col className="w-[28%]" /><col className="w-[20%]" /><col className="w-[30%]" /></colgroup><tbody>
        <tr><Lbl vi="Người đề nghị /" en="Requested by:" /><Val>{requester}</Val><Lbl vi="Số ĐNTT:" en="Request No.:" /><Val className="font-bold">{r.request_no}</Val></tr>
        <tr><Lbl vi="Ngày đề nghị /" en="Request date:" /><Val>{formatDate(r.request_date ?? r.created_at, "vi")}</Val><Lbl vi="Bộ phận /" en="Department:" /><Val>{dept ? `${dept.name_vi} / ${dept.name_en}` : ""}</Val></tr>
        <tr><Lbl vi="Số đơn đặt hàng /" en="PO No.:" /><Val colSpan={3}>{[p?.po_reference, related ? `ĐNMH: ${related.request_no}` : "", p?.invoice_no ? `HĐ / Invoice: ${p.invoice_no}${p?.invoice_date ? ` (${formatDate(p.invoice_date, "vi")})` : ""}` : ""].filter(Boolean).join(" · ")}</Val></tr>
        <tr><Lbl vi="Lý do thanh toán /" en="Payment purpose:" /><Val colSpan={3} className="whitespace-pre-line">{[r.title, p?.payment_purpose, p?.payment_type === "advance" ? "Tạm ứng / Advance" : ""].filter(Boolean).join("\n")}</Val></tr>
      </tbody></table>

      <Section>2. Chi tiết thanh toán / Payment details</Section>
      <div className="overflow-x-auto">
        <table className="w-full table-fixed border-collapse">
          <colgroup><col className="w-[8%]" /><col className="w-[50%]" /><col className="w-[20%]" /><col className="w-[22%]" /></colgroup>
          <thead><tr><Head vi="STT" en="No." /><Head vi="Tên hàng hóa dịch vụ" en="Item description" /><Head vi="Số tiền" en="Amount (VND)" /><Head vi="Ghi chú" en="Notes" /></tr></thead>
          <tbody>
            {b.paymentItems.map((i) => (
              <tr key={i.id}><Val className="text-center">{i.line_no}</Val><Val>{i.description}</Val><Val className="text-right tabular-nums">{vnd(i.amount)}</Val><Val>{i.notes}</Val></tr>
            ))}
            <tr><Lbl vi="Tổng tiền bằng số / Total amount in figures" colSpan={2} /><Val className="text-right font-bold tabular-nums">{vnd(r.total_amount)}</Val><Val /></tr>
          </tbody>
        </table>
      </div>
      <table className="mt-[-1px] w-full table-fixed border-collapse"><colgroup><col className="w-[22%]" /><col className="w-[28%]" /><col className="w-[20%]" /><col className="w-[30%]" /></colgroup><tbody>
        <tr><Lbl vi="Tổng tiền bằng chữ:" en="Total amount in words" /><Val colSpan={3}><Words amount={r.total_amount} /></Val></tr>
        <tr><Lbl vi="Chứng từ kèm theo:" en="Supporting documents" /><Val colSpan={3}>{docs.join("; ")}</Val></tr>
        <tr><Lbl vi="Hình thức thanh toán:" en="Payment method" /><Val colSpan={3}>{[method, p?.beneficiary_name, p?.bank_account_no, p?.bank_name, p?.payment_due_date ? `Hạn / Due: ${formatDate(p.payment_due_date, "vi")}` : ""].filter(Boolean).join(" · ")}</Val></tr>
      </tbody></table>

      <Section>3. Phê duyệt và hậu kiểm / Approval and post-review</Section>
      <table className="w-full table-fixed border-collapse"><colgroup><col className="w-[22%]" /><col className="w-[28%]" /><col className="w-[20%]" /><col className="w-[30%]" /></colgroup><tbody>
        <tr><Lbl vi="Phân loại hàng hóa dịch vụ" en="Classification of Goods and Services" /><Val colSpan={3}>{CLS[r.classification] ?? r.classification}</Val></tr>
        <tr><Lbl vi="Số tiền đề nghị" en="Requested amount" /><Val colSpan={3} className="font-bold">{vnd(r.total_amount)} VNĐ</Val></tr>
        <tr><Lbl vi="Luồng phê duyệt" en="Approval workflow" /><Val colSpan={3} className="font-bold">{r.route_code}</Val></tr>
      </tbody></table>
      <SignOff b={b} />
    </Sheet>
  );
}
