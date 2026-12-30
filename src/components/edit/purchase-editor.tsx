"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/misc";
import { Money } from "@/components/money";
import { lineSubtotal } from "@/lib/domain/money";
import { savePurchaseAction } from "@/server/actions/requests";
import { useAutosave } from "./use-autosave";
import { SaveIndicator } from "./save-indicator";
import { useEditorBus } from "./editor-bus";
import { RequestNoCheck } from "@/components/request-no-check";
import { cn } from "@/lib/utils";
import { cellInput, EditCell, Head, Lbl, predictRoute, routeColumns, Sheet, SheetHeader, SheetSection, SignOffPreview, Val, type SheetCompany } from "@/components/sheet";

export const CLS_LABEL: Record<string, string> = { steel: "Thép / Steel", carton: "Thùng / Carton", subcontract_sewing: "May gia công / Subcontract sewing", other: "Khác / Other" };

export type PurchaseItemInput = { id?: string; key: string; item_code: string; item_name: string; specification: string; unit: string; quantity: string; unit_price: string; notes: string };
export type PurchaseInput = { title: string; department_id: string; classification: string; required_delivery_date: string; delivery_location: string; purpose: string; items: PurchaseItemInput[]; po_code?: string; request_no?: string; requester_name?: string };

const CLASSES = ["steel", "carton", "subcontract_sewing", "other"] as const;
const newKey = () => (typeof crypto !== "undefined" ? crypto.randomUUID() : String(Math.random()));

export function PurchaseEditor({ requestId, initial, lockVersion, editable, departments, quotations, sheet }: {
  requestId: string; initial: PurchaseInput; lockVersion: number; editable: string[];
  departments: { id: string; name_vi: string; name_en: string }[];
  /** section 3 of the form (quotation comparison), rendered between the items and the approval section */
  quotations?: React.ReactNode;
  /** read-only header data of the paper form */
  sheet: { company: SheetCompany; requestNo: string; requestDate: string; requester: string; requesterAccount?: string; requesterEditable?: boolean; threshold: string; routeCols?: Record<string, { vi: string; en: string; hideInPrint?: boolean }[]>; quoteTotal: string | null; poEditable?: boolean; noSuggest?: Record<string, string> };
}) {
  const t = useTranslations("form");
  const tc = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const bus = useEditorBus();
  const [v, setV] = useState<PurchaseInput>(initial);
  const can = (f: string) => editable.includes(f);
  const anyEditable = !!sheet.poEditable || !!sheet.requesterEditable || editable.some((f) => ["title", "department_id", "classification", "required_delivery_date", "delivery_location", "purpose", "items"].includes(f));

  const fieldsKey = editable.join(",");
  const poEditable = !!sheet.poEditable;
  const nameEditable = !!sheet.requesterEditable;
  const save = useCallback(async (lock: number, val: PurchaseInput) => {
    const allowed = fieldsKey.split(",");
    const canSave = (f: string) => allowed.includes(f);
    const data: Record<string, unknown> = {};
    for (const f of ["title", "department_id", "classification", "required_delivery_date", "delivery_location", "purpose"] as const) if (canSave(f)) data[f] = val[f];
    if (poEditable) {
      data.po_code = (val.po_code ?? "").trim();
      if ((val.request_no ?? "").trim()) data.request_no = (val.request_no ?? "").trim();
    }
    if (nameEditable) data.requester_name = val.requester_name ?? "";
    if (canSave("items")) data.items = val.items.filter((i) => i.item_name.trim() || i.unit.trim()).map(({ id, key: _key, ...rest }) => ({ ...(id ? { id } : {}), ...rest, quantity: rest.quantity || "0", unit_price: rest.unit_price || "0" }));
    const r = await savePurchaseAction(requestId, lock, data);
    if (r.ok) router.refresh();
    return r;
  }, [requestId, fieldsKey, router, poEditable, nameEditable]);

  const auto = useAutosave(v, lockVersion, save, anyEditable, 1500, bus);
  useEffect(() => bus.register({ flush: auto.flush, getLock: auto.getLock }), [bus, auto.flush, auto.getLock]);

  // Items saved on the server get ids; pick them up after refresh so quotation lines can reference them.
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

  const total = useMemo(() => v.items.reduce((s, i) => { try { return s + lineSubtotal(i.quantity || 0, i.unit_price || 0); } catch { return s; } }, BigInt(0)), [v.items]);
  const set = <K extends keyof PurchaseInput>(k: K, val: PurchaseInput[K]) => setV((c) => ({ ...c, [k]: val }));
  const setItem = (key: string, patch: Partial<PurchaseItemInput>) => set("items", v.items.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  const num = (s: string) => s.replace(/[^\d.]/g, "");

  const route = predictRoute(v.classification, sheet.quoteTotal ? BigInt(sheet.quoteTotal) : total, BigInt(sheet.threshold));
  const dis = (f: string) => !can(f);

  return (
    <Sheet>
      <SheetHeader company={sheet.company} vi="PHIẾU ĐỀ NGHỊ MUA HÀNG HÓA DỊCH VỤ" en="PURCHASE REQUEST FORM"
        aside={<SaveIndicator state={auto.state} savedAt={auto.savedAt} error={auto.error} />} />

      <SheetSection>1. Thông tin đề nghị / Request details</SheetSection>
      <table className="w-full table-fixed border-collapse">
        <colgroup><col className="w-[22%]" /><col className="w-[28%]" /><col className="w-[20%]" /><col className="w-[30%]" /></colgroup>
        <tbody>
          <tr><Lbl vi="Ngày đề nghị:" en="Request date" /><Val>{sheet.requestDate}</Val><Lbl vi="Số ĐNMH:" en="Request No.:" htmlFor="reqno" />
            {sheet.poEditable
              ? <EditCell><input id="reqno" className={cn(cellInput, "font-mono font-bold uppercase")} value={v.request_no ?? ""} maxLength={40}
                  placeholder={sheet.noSuggest?.[v.classification] ?? "DNMH_261225_THEP_001"} onChange={(e) => set("request_no", e.target.value.toUpperCase())} />
                  <div className="px-1.5 pb-1"><RequestNoCheck value={v.request_no ?? ""} excludeId={requestId} onUse={(n) => set("request_no", n)} /></div></EditCell>
              : <Val className="font-bold">{sheet.requestNo}</Val>}</tr>
          <tr><Lbl vi="Mã PO (nếu có):" en="PO code (optional)" htmlFor="po" />
            <EditCell colSpan={3}><input id="po" className={cn(cellInput, "font-mono")} value={v.po_code ?? ""} maxLength={60} disabled={!sheet.poEditable}
              placeholder="Không bắt buộc / optional" onChange={(e) => set("po_code", e.target.value)} /></EditCell></tr>
          <tr><Lbl vi="Người đề nghị /" en="Requested by:" htmlFor="reqname" />
            {nameEditable
              ? <EditCell><input id="reqname" className={cellInput} value={v.requester_name ?? ""} maxLength={120} placeholder={sheet.requesterAccount} onChange={(e) => set("requester_name", e.target.value)} /></EditCell>
              : <Val>{sheet.requester}</Val>}
            <Lbl vi="Bộ phận /" en="Department:" htmlFor="dept" />
            <EditCell><select id="dept" className={cellInput} value={v.department_id} disabled={dis("department_id")} onChange={(e) => set("department_id", e.target.value)}>
              {departments.map((d) => <option key={d.id} value={d.id}>{locale === "vi" ? d.name_vi : d.name_en}</option>)}
            </select></EditCell></tr>
          <tr><Lbl vi="Ngày cần có hàng:" en="Required delivery date" htmlFor="rdd" />
            <EditCell><input id="rdd" type="date" className={cellInput} value={v.required_delivery_date} disabled={dis("required_delivery_date")} onChange={(e) => set("required_delivery_date", e.target.value)} /></EditCell>
            <Lbl vi="Địa điểm nhận hàng:" en="Delivery location" htmlFor="loc" />
            <EditCell><input id="loc" className={cellInput} value={v.delivery_location} maxLength={300} disabled={dis("delivery_location")} onChange={(e) => set("delivery_location", e.target.value)} /></EditCell></tr>
          <tr><Lbl vi="Tiêu đề (tóm tắt) /" en="Title" htmlFor="title" />
            <EditCell colSpan={3}><input id="title" className={cn(cellInput, "font-medium")} value={v.title} maxLength={200} disabled={dis("title")} placeholder={t("titlePlaceholder")} onChange={(e) => set("title", e.target.value)} /></EditCell></tr>
          <tr><Lbl vi="Lý do mua /" en="Reason for purchase:" htmlFor="purpose" />
            <EditCell colSpan={3}><textarea id="purpose" rows={3} className={cn(cellInput, "resize-y")} value={v.purpose} maxLength={2000} disabled={dis("purpose")} onChange={(e) => set("purpose", e.target.value)} /></EditCell></tr>
        </tbody>
      </table>

      <SheetSection>2. Chi tiết mua hàng hóa, dịch vụ / Details of Goods and Services Purchased</SheetSection>
      {!can("items") ? <Alert tone="info" className="mb-2">{t("readOnly")}</Alert> : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] table-fixed border-collapse">
          <colgroup><col className="w-[6%]" /><col className="w-[14%]" /><col className="w-[31%]" /><col className="w-[8%]" /><col className="w-[10%]" /><col className="w-[12%]" /><col className="w-[14%]" /><col className="w-[5%]" /></colgroup>
          <thead><tr>
            <Head vi="STT" en="No" /><Head vi="Mã hàng hóa vật tư" en="Material Code" /><Head vi="Tên hàng hóa vật tư dịch vụ" en="Material Description" /><Head vi="ĐVT" en="Unit" />
            <Head vi="Số lượng" en="Quantity" /><Head vi="Đơn giá" en="Unit price" /><Head vi="Thành tiền" en="Amount" /><th className="border border-slate-400 bg-slate-200"><span className="sr-only">{tc("remove")}</span></th>
          </tr></thead>
          <tbody>
            {v.items.map((i, idx) => {
              let sub = "0"; try { sub = lineSubtotal(i.quantity || 0, i.unit_price || 0).toString(); } catch { /* invalid input */ }
              return (
                <tr key={i.key}>
                  <Val className="text-center">{idx + 1}</Val>
                  <EditCell><input aria-label={`${t("itemCode")} ${idx + 1}`} className={cellInput} value={i.item_code} maxLength={50} disabled={dis("items")} onChange={(e) => setItem(i.key, { item_code: e.target.value })} /></EditCell>
                  <EditCell><input aria-label={`${t("itemName")} ${idx + 1}`} className={cellInput} value={i.item_name} maxLength={300} disabled={dis("items")} onChange={(e) => setItem(i.key, { item_name: e.target.value })} /></EditCell>
                  <EditCell><input aria-label={`${t("unit")} ${idx + 1}`} className={cellInput} value={i.unit} maxLength={30} disabled={dis("items")} onChange={(e) => setItem(i.key, { unit: e.target.value })} /></EditCell>
                  <EditCell><input aria-label={`${t("quantity")} ${idx + 1}`} inputMode="decimal" className={cn(cellInput, "text-right tabular-nums")} value={i.quantity} disabled={dis("items")} onChange={(e) => setItem(i.key, { quantity: num(e.target.value) })} /></EditCell>
                  <EditCell><input aria-label={`${t("unitPrice")} ${idx + 1}`} inputMode="decimal" className={cn(cellInput, "text-right tabular-nums")} value={i.unit_price} disabled={dis("items")} onChange={(e) => setItem(i.key, { unit_price: num(e.target.value) })} /></EditCell>
                  <Val className="text-right tabular-nums"><Money value={sub} unit={false} /></Val>
                  <Val className="p-0 text-center">{can("items") ? <button type="button" className="p-1.5 text-slate-500 hover:text-red-600" aria-label={`${tc("remove")} ${idx + 1}`} onClick={() => set("items", v.items.filter((x) => x.key !== i.key))}><Trash2 className="size-4" /></button> : null}</Val>
                </tr>
              );
            })}
            <tr><Lbl vi="Tổng cộng / Total" colSpan={6} /><Val className="text-right font-bold tabular-nums"><Money value={total.toString()} unit={false} /></Val><Val /></tr>
          </tbody>
        </table>
      </div>
      {can("items") ? (
        <Button className="mt-2" variant="outline" size="sm" onClick={() => set("items", [...v.items, { key: newKey(), item_code: "", item_name: "", specification: "", unit: "", quantity: "1", unit_price: "0", notes: "" }])}>
          <Plus />{t("addItem")}
        </Button>
      ) : null}

      <SheetSection>3. So sánh báo giá / Quotation comparison</SheetSection>
      {quotations}

      <SheetSection>4. Ký xác nhận, phê duyệt và hậu kiểm / Signature, approval and post-review</SheetSection>
      <table className="w-full table-fixed border-collapse">
        <colgroup><col className="w-[30%]" /><col className="w-[70%]" /></colgroup>
        <tbody>
          <tr><Lbl vi="Phân loại hàng hóa dịch vụ" en="Classification of Goods and Services" htmlFor="cls" />
            <EditCell><select id="cls" className={cellInput} value={v.classification} disabled={dis("classification")} onChange={(e) => { set("classification", e.target.value); bus.emit({ classification: e.target.value }); }}>
              {CLASSES.map((c) => <option key={c} value={c}>{CLS_LABEL[c]}</option>)}
            </select></EditCell></tr>
          <tr><Lbl vi="Luồng phê duyệt" en="Approval workflow" /><Val className="font-bold">{route ?? ""} <span className="font-normal text-xs text-slate-600">{t("routeHint")}</span></Val></tr>
        </tbody>
      </table>
      <SignOffPreview cols={(route && sheet.routeCols?.[route]) || routeColumns("purchase", route)} />
    </Sheet>
  );
}
