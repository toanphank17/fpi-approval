"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/misc";
import { Money } from "@/components/money";
import { toBigIntVnd } from "@/lib/domain/money";
import { vndToEnglishWords, vndToVietnameseWords } from "@/lib/domain/vnd-words";
import { savePaymentAction } from "@/server/actions/requests";
import { useAutosave } from "./use-autosave";
import { SaveIndicator } from "./save-indicator";
import { useEditorBus } from "./editor-bus";
import { cn } from "@/lib/utils";
import { CLS_LABEL } from "./purchase-editor";
import { cellInput, EditCell, Head, Lbl, predictRoute, routeColumns, Sheet, SheetHeader, SheetSection, SignOffPreview, Val, type SheetCompany } from "@/components/sheet";

export type PaymentItemInput = { id?: string; key: string; description: string; amount: string; notes: string; purchase_request_id?: string };
export type PaymentInput = {
  title: string; department_id: string; classification: string; related_purchase_request_id: string; po_reference: string; grn_reference: string;
  invoice_no: string; invoice_date: string; payment_purpose: string; payment_type: "regular" | "advance"; payment_due_date: string;
  payment_method: "bank_transfer" | "cash"; beneficiary_name: string; bank_account_no: string; bank_name: string; supplier_id: string; items: PaymentItemInput[]; requester_name?: string;
  /** Tom (2026-12-31): the ĐNMH this payment pays, in order; each has one line with the amount paid this time */
  purchase_ids: string[];
};
const SCALARS = ["title", "department_id", "classification", "po_reference", "grn_reference", "invoice_no", "invoice_date",
  "payment_purpose", "payment_type", "payment_due_date", "payment_method", "beneficiary_name", "bank_account_no", "bank_name", "supplier_id"] as const;
export type PurchaseOption = { id: string; request_no: string; title: string; total_amount: string; classification: string; po_code?: string | null; purpose?: string; supplier_id?: string;
  /** already requested by other sent ĐNTTs */ used?: string };
const CLASSES = ["steel", "carton", "subcontract_sewing", "other"] as const;
const newKey = () => crypto.randomUUID();

export function PaymentEditor({ requestId, initial, lockVersion, editable, departments, suppliers, purchases, sheet }: {
  requestId: string; initial: PaymentInput; lockVersion: number; editable: string[];
  departments: { id: string; name_vi: string; name_en: string }[]; suppliers: { id: string; name: string; bank_account_no?: string | null; bank_name?: string | null }[];
  purchases: PurchaseOption[];
  /** read-only header data of the paper form */
  sheet: { company: SheetCompany; requestNo: string; requestDate: string; requester: string; requesterAccount?: string; requesterEditable?: boolean; threshold: string; routeCols?: Record<string, { vi: string; en: string; hideInPrint?: boolean }[]>; documents: string[] };
}) {
  const t = useTranslations("form");
  const tc = useTranslations("common");
  const tpt = useTranslations("paymentType");
  const tpm = useTranslations("paymentMethod");
  const locale = useLocale();
  const router = useRouter();
  const bus = useEditorBus();
  const [v, setV] = useState<PaymentInput>(initial);
  const can = (f: string) => editable.includes(f);
  const nameEditable = !!sheet.requesterEditable;
  const anyEditable = editable.length > 0 || nameEditable;

  const fieldsKey = editable.join(",");
  const save = useCallback(async (lock: number, val: PaymentInput) => {
    const allowed = fieldsKey.split(",");
    const canSave = (f: string) => allowed.includes(f);
    const data: Record<string, unknown> = {};
    for (const f of SCALARS) if (canSave(f)) data[f] = val[f];
    if (nameEditable) data.requester_name = val.requester_name ?? "";
    if (canSave("related_purchase_request_id")) data.purchase_ids = val.purchase_ids;
    if (canSave("items")) data.items = val.items.filter((i) => i.description.trim()).map(({ id, key: _key, purchase_request_id, ...rest }) =>
      ({ ...(id ? { id } : {}), ...rest, amount: rest.amount || "0", ...(purchase_request_id ? { purchase_request_id } : {}) }));
    const r = await savePaymentAction(requestId, lock, data);
    if (r.ok) router.refresh();
    return r;
  }, [requestId, fieldsKey, router, nameEditable]);
  const auto = useAutosave(v, lockVersion, save, anyEditable, 1500, bus);
  useEffect(() => bus.register({ flush: auto.flush, getLock: auto.getLock }), [bus, auto.flush, auto.getLock]);
  // Rows saved on the server get ids; adopt them after a refresh so later saves update instead of re-inserting.
  const [seenItems, setSeenItems] = useState(initial.items);
  if (seenItems !== initial.items) {
    setSeenItems(initial.items);
    setV((cur) => {
      let changed = false;
      const items = cur.items.map((i, idx) => { const sid = initial.items[idx]?.id; if (!i.id && sid) { changed = true; return { ...i, id: sid }; } return i; });
      return changed ? { ...cur, items } : cur;
    });
  }

  const total = useMemo(() => v.items.reduce((s, i) => { try { return s + toBigIntVnd(i.amount || 0); } catch { return s; } }, BigInt(0)), [v.items]);
  const set = <K extends keyof PaymentInput>(k: K, val: PaymentInput[K]) => setV((c) => ({ ...c, [k]: val }));
  const setItem = (key: string, patch: Partial<PaymentItemInput>) => set("items", v.items.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  const digits = (s: string) => s.replace(/\D/g, "");

  const dis = (f: string) => !can(f);
  const cell = (f: (typeof SCALARS)[number], label: string, props: React.ComponentProps<"input"> = {}) => (
    <input id={`p-${f}`} aria-label={label} className={cellInput} value={v[f] as string} disabled={dis(f)} onChange={(e) => set(f, e.target.value as never)} {...props} />
  );
  const route = predictRoute(v.classification, total, BigInt(sheet.threshold));
  const fmt = (n: string | number) => Number(n).toLocaleString("vi-VN");
  const byId = (id?: string) => purchases.find((p) => p.id === id);
  const left = (p: PurchaseOption) => Math.max(0, Math.round(Number(p.total_amount) - Number(p.used ?? 0)));
  const first = byId(v.purchase_ids[0]);
  // several ĐNMH on one ĐNTT: same supplier and classification as the first one, and something left to pay
  const addable = purchases.filter((p) => !v.purchase_ids.includes(p.id) && left(p) > 0
    && (!first || (p.classification === first.classification && (p.supplier_id ?? "") === (first.supplier_id ?? ""))));
  const addPurchase = (id: string) => {
    const pr = byId(id);
    if (!pr) return;
    const isFirst = v.purchase_ids.length === 0;
    // the first ĐNMH fills in what it already holds; fields the requester has typed are kept
    setV((c) => {
      const sup = suppliers.find((s) => s.id === pr.supplier_id);
      const blank = c.items.filter((i) => !i.description.trim() && !Number(i.amount || 0));
      const items = c.items.filter((i) => !blank.includes(i));
      const line: PaymentItemInput = { key: newKey(), description: `Thanh toán theo ${pr.request_no}`, amount: String(left(pr)), notes: "", purchase_request_id: pr.id };
      // the ĐNMH lines come first, in the order they were added
      const at = items.filter((i) => i.purchase_request_id).length;
      return {
        ...c, purchase_ids: [...c.purchase_ids, pr.id], items: [...items.slice(0, at), line, ...items.slice(at)],
        ...(isFirst ? {
          ...(can("classification") ? { classification: pr.classification } : {}),
          title: c.title.trim() ? c.title : `Thanh toán: ${pr.title}`.slice(0, 200),
          payment_purpose: c.payment_purpose.trim() ? c.payment_purpose : (pr.purpose ?? ""),
          po_reference: c.po_reference.trim() ? c.po_reference : (pr.po_code ?? ""),
          ...(sup && !c.supplier_id ? { supplier_id: sup.id, beneficiary_name: c.beneficiary_name || sup.name,
            bank_account_no: c.bank_account_no || (sup.bank_account_no ?? ""), bank_name: c.bank_name || (sup.bank_name ?? "") } : {}),
        } : {}),
      };
    });
    if (isFirst) bus.emit({ classification: pr.classification });
  };
  const removePurchase = (id: string) => setV((c) => ({ ...c, purchase_ids: c.purchase_ids.filter((x) => x !== id), items: c.items.filter((i) => i.purchase_request_id !== id) }));

  return (
    <Sheet>
      <SheetHeader company={sheet.company} vi="ĐỀ NGHỊ THANH TOÁN" en="PAYMENT REQUEST FORM"
        aside={<SaveIndicator state={auto.state} savedAt={auto.savedAt} error={auto.error} />} />

      <SheetSection>1. Thông tin đề nghị / Request details</SheetSection>
      <table className="w-full table-fixed border-collapse">
        <colgroup><col className="w-[22%]" /><col className="w-[28%]" /><col className="w-[20%]" /><col className="w-[30%]" /></colgroup>
        <tbody>
          <tr><Lbl vi="Người đề nghị /" en="Requested by:" htmlFor="p-reqname" />
            {nameEditable
              ? <EditCell><input id="p-reqname" className={cellInput} value={v.requester_name ?? ""} maxLength={120} placeholder={sheet.requesterAccount} onChange={(e) => set("requester_name", e.target.value)} /></EditCell>
              : <Val>{sheet.requester}</Val>}<Lbl vi="Số ĐNTT:" en="Request No.:" /><Val className="font-bold">{sheet.requestNo}</Val></tr>
          <tr><Lbl vi="Ngày đề nghị /" en="Request date:" /><Val>{sheet.requestDate}</Val>
            <Lbl vi="Bộ phận /" en="Department:" htmlFor="p-dept" />
            <EditCell><select id="p-dept" className={cellInput} value={v.department_id} disabled={dis("department_id")} onChange={(e) => set("department_id", e.target.value)}>
              {departments.map((d) => <option key={d.id} value={d.id}>{locale === "vi" ? d.name_vi : d.name_en}</option>)}
            </select></EditCell></tr>
          <tr><Lbl vi="Số đơn đặt hàng /" en="PO No.:" htmlFor="p-po_reference" /><EditCell>{cell("po_reference", t("poReference"), { maxLength: 100 })}</EditCell>
            <Lbl vi="ĐNMH liên quan" en="Related purchase request" htmlFor="p-rel" />
            <EditCell><select id="p-rel" className={cellInput} value="" disabled={dis("related_purchase_request_id") || !addable.length} onChange={(e) => addPurchase(e.target.value)}>
              <option value="">{v.purchase_ids.length ? t("addPurchase") : t("noPurchaseLink")}</option>
              {addable.map((p) => <option key={p.id} value={p.id}>{p.request_no} · {p.title} · {t("linkedPurchaseHint", { total: fmt(p.total_amount), used: fmt(p.used ?? "0"), left: fmt(String(left(p))) })}</option>)}
            </select>
            {v.purchase_ids.length ? <span className="block px-1 pb-1 text-[11px] text-slate-500">{t("sameSupplierHint")}</span> : null}</EditCell></tr>
          <tr><Lbl vi="Số hóa đơn" en="Invoice No." htmlFor="p-invoice_no" /><EditCell>{cell("invoice_no", t("invoiceNo"), { maxLength: 100 })}</EditCell>
            <Lbl vi="Ngày hóa đơn" en="Invoice date" htmlFor="p-invoice_date" /><EditCell>{cell("invoice_date", t("invoiceDate"), { type: "date" })}</EditCell></tr>
          <tr><Lbl vi="Tiêu đề (tóm tắt) /" en="Title" htmlFor="p-title" />
            <EditCell colSpan={3}><input id="p-title" className={cn(cellInput, "font-medium")} value={v.title} maxLength={200} disabled={dis("title")} placeholder={t("titlePlaceholder")} onChange={(e) => set("title", e.target.value)} /></EditCell></tr>
          <tr><Lbl vi="Lý do thanh toán /" en="Payment purpose:" htmlFor="p-purpose" />
            <EditCell colSpan={2}><textarea id="p-purpose" rows={3} className={cn(cellInput, "resize-y")} value={v.payment_purpose} maxLength={2000} disabled={dis("payment_purpose")} onChange={(e) => set("payment_purpose", e.target.value)} /></EditCell>
            <EditCell><select aria-label={t("paymentType")} className={cellInput} value={v.payment_type} disabled={dis("payment_type")} onChange={(e) => set("payment_type", e.target.value as PaymentInput["payment_type"])}>
              <option value="regular">{tpt("regular")}</option><option value="advance">{tpt("advance")}</option>
            </select></EditCell></tr>
        </tbody>
      </table>

      <SheetSection>2. Chi tiết thanh toán / Payment details</SheetSection>
      {!can("items") ? <Alert tone="info" className="mb-2">{t("readOnly")}</Alert> : null}
      <table className="w-full table-fixed border-collapse">
        <colgroup><col className="w-[8%]" /><col className="w-[47%]" /><col className="w-[20%]" /><col className="w-[20%]" /><col className="w-[5%]" /></colgroup>
        <thead><tr><Head vi="STT" en="No." /><Head vi="Tên hàng hóa dịch vụ" en="Item description" /><Head vi="Số tiền" en="Amount (VND)" /><Head vi="Ghi chú" en="Notes" />
          <th className="border border-slate-400 bg-slate-200"><span className="sr-only">{tc("remove")}</span></th></tr></thead>
        <tbody>
          {v.items.map((i, idx) => {
            const pr = byId(i.purchase_request_id);
            const over = !!pr && Number(i.amount || 0) > left(pr);
            const pct = pr && Number(pr.total_amount) > 0 ? Math.round((Number(i.amount || 0) / Number(pr.total_amount)) * 10000) / 100 : null;
            return (
            <tr key={i.key} data-testid={pr ? "pay-line-purchase" : undefined}>
              <Val className="text-center">{idx + 1}</Val>
              <EditCell><input aria-label={`${t("description")} ${idx + 1}`} className={cellInput} value={i.description} maxLength={500} disabled={dis("items")} onChange={(e) => setItem(i.key, { description: e.target.value })} />
                {pr ? <div className="flex flex-wrap items-center gap-x-2 px-1 pb-1 text-[11px] text-slate-600">
                  <span>{t("linkedPurchaseHint", { total: fmt(pr.total_amount), used: fmt(pr.used ?? "0"), left: fmt(left(pr)) })}</span>
                  <label className="inline-flex items-center gap-1">
                    <input aria-label={`${t("percentOfPurchase")} ${idx + 1}`} data-testid="pay-pct" inputMode="decimal" className="w-14 rounded border border-slate-300 px-1 text-right" disabled={dis("items")}
                      value={pct ?? ""} onChange={(e) => {
                        const n = Number(e.target.value.replace(",", ".").replace(/[^\d.]/g, ""));
                        if (Number.isFinite(n)) setItem(i.key, { amount: String(Math.round((Number(pr.total_amount) * Math.min(n, 100)) / 100)) });
                      }} />{t("percentOfPurchase")}</label>
                  {over ? <span className="font-medium text-red-600" data-testid="pay-over">{t("overRemaining")}</span> : null}
                </div> : null}</EditCell>
              <EditCell><input aria-label={`${tc("amount")} ${idx + 1}`} inputMode="numeric" className={cn(cellInput, "text-right tabular-nums", over && "text-red-600")} value={i.amount} disabled={dis("items")} onChange={(e) => setItem(i.key, { amount: digits(e.target.value) })} /></EditCell>
              <EditCell><input aria-label={`${tc("notes")} ${idx + 1}`} className={cellInput} value={i.notes} maxLength={500} disabled={dis("items")} placeholder={pr ? t("payNotePlaceholder") : undefined} onChange={(e) => setItem(i.key, { notes: e.target.value })} /></EditCell>
              <Val className="p-0 text-center">{can("items") && (!pr || can("related_purchase_request_id")) ? <button type="button" className="p-1.5 text-slate-500 hover:text-red-600" aria-label={pr ? `${t("unlinkPurchase")} ${pr.request_no}` : `${tc("remove")} ${idx + 1}`}
                onClick={() => (pr ? removePurchase(pr.id) : set("items", v.items.filter((x) => x.key !== i.key)))}><Trash2 className="size-4" /></button> : null}</Val>
            </tr>
            );
          })}
          <tr><Lbl vi="Tổng tiền bằng số / Total amount in figures" colSpan={2} /><Val className="text-right font-bold tabular-nums"><Money value={total.toString()} unit={false} /></Val><Val colSpan={2} /></tr>
        </tbody>
      </table>
      {can("items") ? <Button className="mt-2" variant="outline" size="sm" onClick={() => set("items", [...v.items, { key: newKey(), description: "", amount: "0", notes: "" }])}><Plus />{t("addItem")}</Button> : null}
      <table className="mt-2 w-full table-fixed border-collapse">
        <colgroup><col className="w-[22%]" /><col className="w-[28%]" /><col className="w-[20%]" /><col className="w-[30%]" /></colgroup>
        <tbody>
          <tr><Lbl vi="Tổng tiền bằng chữ:" en="Total amount in words" /><Val colSpan={3} className="italic">{vndToVietnameseWords(total.toString())}<span className="block text-slate-600">({vndToEnglishWords(total.toString())})</span></Val></tr>
          <tr><Lbl vi="Chứng từ kèm theo:" en="Supporting documents" /><Val colSpan={3}>{sheet.documents.length ? sheet.documents.join("; ") : <span className="text-slate-500">{t("supportingDocsHint")}</span>}</Val></tr>
          <tr><Lbl vi="Hình thức thanh toán:" en="Payment method" htmlFor="p-method" />
            <EditCell><select id="p-method" className={cellInput} value={v.payment_method} disabled={dis("payment_method")} onChange={(e) => set("payment_method", e.target.value as PaymentInput["payment_method"])}>
              <option value="bank_transfer">{tpm("bank_transfer")}</option><option value="cash">{tpm("cash")}</option>
            </select></EditCell>
            <Lbl vi="Hạn thanh toán" en="Due date" htmlFor="p-payment_due_date" /><EditCell>{cell("payment_due_date", t("dueDate"), { type: "date" })}</EditCell></tr>
          <tr><Lbl vi="Nhà cung cấp" en="Supplier" htmlFor="p-sup" />
            <EditCell><select id="p-sup" className={cellInput} value={v.supplier_id} disabled={dis("supplier_id")} onChange={(e) => {
              const s = suppliers.find((x) => x.id === e.target.value);
              setV((c) => ({ ...c, supplier_id: e.target.value,
                ...(s && !c.beneficiary_name && can("beneficiary_name") ? { beneficiary_name: s.name } : {}),
                ...(s?.bank_account_no && !c.bank_account_no && can("bank_account_no") ? { bank_account_no: s.bank_account_no } : {}),
                ...(s?.bank_name && !c.bank_name && can("bank_name") ? { bank_name: s.bank_name } : {}) }));
            }}>
              <option value="">{t("selectSupplier")}</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select></EditCell>
            <Lbl vi="Người thụ hưởng" en="Beneficiary" htmlFor="p-beneficiary_name" /><EditCell>{cell("beneficiary_name", t("beneficiary"), { maxLength: 300 })}</EditCell></tr>
          <tr><Lbl vi="Số tài khoản" en="Bank account No." htmlFor="p-bank_account_no" /><EditCell>{cell("bank_account_no", t("bankAccount"), { maxLength: 50 })}</EditCell>
            <Lbl vi="Ngân hàng" en="Bank" htmlFor="p-bank_name" /><EditCell>{cell("bank_name", t("bankName"), { maxLength: 200 })}</EditCell></tr>
        </tbody>
      </table>

      <SheetSection>3. Phê duyệt và hậu kiểm / Approval and post-review</SheetSection>
      <table className="w-full table-fixed border-collapse">
        <colgroup><col className="w-[30%]" /><col className="w-[70%]" /></colgroup>
        <tbody>
          <tr><Lbl vi="Phân loại hàng hóa dịch vụ" en="Classification of Goods and Services" htmlFor="p-cls" />
            <EditCell><select id="p-cls" className={cellInput} value={v.classification} disabled={dis("classification")} onChange={(e) => { set("classification", e.target.value); bus.emit({ classification: e.target.value }); }}>
              {CLASSES.map((c) => <option key={c} value={c}>{CLS_LABEL[c]}</option>)}
            </select></EditCell></tr>
          <tr><Lbl vi="Số tiền đề nghị" en="Requested amount" /><Val className="font-bold"><Money value={total.toString()} /></Val></tr>
          <tr><Lbl vi="Luồng phê duyệt" en="Approval workflow" /><Val className="font-bold">{route ?? ""} <span className="font-normal text-xs text-slate-600">{t("routeHint")}</span></Val></tr>
        </tbody>
      </table>
      <SignOffPreview cols={(route && sheet.routeCols?.[route]) || routeColumns("payment", route)} />
    </Sheet>
  );
}
