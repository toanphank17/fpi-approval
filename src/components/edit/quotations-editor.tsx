"use client";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CheckCircle2, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Head, Lbl, Val } from "@/components/sheet";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, NativeSelect, Textarea, Label } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { Money } from "@/components/money";
import { lineSubtotal, vatAmount } from "@/lib/domain/money";
import type { Quotation } from "@/server/request-bundle";
import { confirmSupplierAction, deleteQuotationAction, saveQuotationAction, setQuotationExceptionAction, upsertSupplierAction } from "@/server/actions/requests";
import { useErrorText } from "@/components/use-error-text";
import { useEditorBus } from "./editor-bus";

type Item = { id: string; line_no: number; item_code: string | null; item_name: string; specification: string | null; unit: string; quantity: string };
type Supplier = { id: string; name: string };

export function QuotationsEditor({ requestId, companyId, items, quotations, suppliers, selectedId, selectionReason, confirmedAt, exception, exceptionReason,
  exceptionAllowed, canEdit, canException, threshold, minBelow, minAtOrAbove }: {
  requestId: string; companyId: string; items: Item[]; quotations: Quotation[]; suppliers: Supplier[]; selectedId: string | null; selectionReason: string;
  confirmedAt: string | null; exception: boolean; exceptionReason: string; exceptionAllowed: boolean; canEdit: boolean; canException: boolean;
  threshold: string; minBelow: number; minAtOrAbove: number;
}) {
  const t = useTranslations("quotation");
  const tc = useTranslations("common");
  const errorText = useErrorText();
  const router = useRouter();
  const bus = useEditorBus();
  const [editing, setEditing] = useState<Quotation | "new" | null>(null);
  const [selecting, setSelecting] = useState<Quotation | null>(null);
  const [pending, start] = useTransition();
  const [exc, setExc] = useState({ on: exception, reason: exceptionReason });

  const selected = quotations.find((q) => q.id === selectedId);
  const basis = selected ? BigInt(selected.total_payable) : quotations.reduce((m, q) => (BigInt(q.total_payable) > m ? BigInt(q.total_payable) : m), BigInt(0));
  const required = basis >= BigInt(threshold) ? minAtOrAbove : minBelow;
  const comparable = quotations.filter((q) => q.is_comparable).length;

  const withLock = (fn: (lock: number) => Promise<{ ok: boolean; error?: { code: string; detail?: string } }>, okMsg?: string, after?: () => void) => start(async () => {
    const lock = await bus.flushAll();
    if (lock === null) { toast.error(errorText({ code: "SAVE_FIRST" })); return; }
    const r = await fn(lock);
    if (!r.ok) { toast.error(errorText(r.error as never)); return; }
    if (okMsg) toast.success(okMsg);
    after?.();
    router.refresh();
  });

  const cols = Math.max(3, quotations.length);
  const slots = Array.from({ length: cols }, (_, i) => quotations[i]);
  const selIdx = selected ? quotations.indexOf(selected) : -1;
  const firstEmpty = quotations.length;

  return (
    <div className="flex flex-col gap-2">
      {!items.length ? <Alert tone="info">{t("noItems")}</Alert> : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] table-fixed border-collapse">
          <colgroup><col className="w-[22%]" />{slots.map((_, i) => <col key={i} />)}</colgroup>
          <thead><tr><Head vi="Tiêu chí / Criteria" />{slots.map((_, i) => <Head key={i} vi={`Nhà cung cấp ${i + 1}`} en={`Supplier ${i + 1}`} />)}</tr></thead>
          <tbody>
            <tr><Lbl vi="Tên nhà cung cấp" en="Supplier name" />{slots.map((q, i) => (
              <Val key={i} className={q && q.id === selectedId ? "bg-emerald-50" : undefined}>
                {q ? <>{q.supplier?.name}{q.id === selectedId ? <span className="ml-1 inline-flex items-center gap-0.5 text-xs font-semibold text-emerald-700"><CheckCircle2 className="size-3" />{t("selected")}</span> : null}</>
                  : canEdit && items.length && i === firstEmpty ? <button type="button" className="inline-flex items-center gap-1 text-sm font-medium text-emerald-700 hover:underline" onClick={() => setEditing("new")}><Plus className="size-4" />{t("addSupplier")}</button> : null}
              </Val>))}</tr>
            <tr><Lbl vi="Tổng thanh toán (VND)" en="Total payable" />{slots.map((q, i) => <Val key={i} className="text-right tabular-nums">{q ? <Money value={q.total_payable} unit={false} /> : null}</Val>)}</tr>
            <tr><Lbl vi="Ngày dự kiến giao" en="Expected delivery date" />{slots.map((q, i) => <Val key={i}>{q?.delivery_lead_time}</Val>)}</tr>
            <tr><Lbl vi="Ghi chú" en="Note" />{slots.map((q, i) => <Val key={i} className="whitespace-pre-line">{q ? [q.payment_terms ? `TT: ${q.payment_terms}` : "", q.notes ?? ""].filter(Boolean).join("\n") : null}</Val>)}</tr>
            {canEdit && quotations.length ? (
              <tr><Lbl vi="Thao tác" en="Actions" />{slots.map((q, i) => (
                <Val key={i}>{q ? (
                  <div className="flex flex-wrap gap-1">
                    <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setEditing(q)}><Pencil />{tc("edit")}</Button>
                    <Button size="sm" variant="ghost" className="h-7 px-2" disabled={pending} onClick={() => withLock((l) => deleteQuotationAction(requestId, l, q.id))} aria-label={`${t("deleteQuotation")} ${i + 1}`}><Trash2 /></Button>
                    <Button size="sm" variant={q.id === selectedId ? "subtle" : "outline"} className="h-7 px-2" onClick={() => setSelecting(q)}>{q.id === selectedId ? t("confirmSelection") : t("select")}</Button>
                  </div>) : null}</Val>))}</tr>
            ) : null}
            <tr><Val colSpan={cols + 1} className="text-xs italic">So sánh tối thiểu 2 báo giá dưới 50 triệu hoặc 3 báo giá từ 50 triệu.<br />Compare at least 2 quotes below VND 50m or 3 quotes from VND 50m.
              <span className={comparable >= required || exc.on ? "ml-2 not-italic font-semibold text-emerald-700" : "ml-2 not-italic font-semibold text-amber-700"}>({t("count", { count: comparable, required })})</span></Val></tr>
            <tr><Lbl vi="Nhà cung cấp đề xuất" en="Recommended supplier" /><Val colSpan={cols}>{selected ? `Nhà cung cấp ${selIdx + 1} / Supplier ${selIdx + 1}: ${selected.supplier?.name ?? ""}` : <span className="text-amber-700">{t("notConfirmed")}</span>}</Val></tr>
            <tr><Lbl vi="Lý do lựa chọn /" en="Reason for selection" /><Val colSpan={cols}>{selected ? selectionReason : ""}</Val></tr>
            <tr><Lbl vi="Tổng tiền báo giá /" en="Proposed total" /><Val colSpan={cols} className="font-bold">{selected ? <Money value={selected.total_payable} /> : null}</Val></tr>
          </tbody>
        </table>
      </div>
      {confirmedAt ? <p className="text-xs text-green-700">✓ {t("confirmedBy", { time: new Date(confirmedAt).toLocaleString() })}</p> : null}
      <p className="text-xs text-muted-foreground">{t("attachmentHint")} {t("backendCalc")}</p>
        {canException ? (
          <div className="rounded-md border border-border p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={exc.on} disabled={!exceptionAllowed && !exc.on} onChange={(e) => setExc((c) => ({ ...c, on: e.target.checked }))} />
              {t("exception")}
            </label>
            <p className="mt-1 text-xs text-muted-foreground">{exceptionAllowed ? t("exceptionHint") : t("exceptionDisabled")}</p>
            {exc.on ? (
              <div className="mt-2 flex flex-col gap-2">
                <Textarea aria-label={t("exceptionReason")} placeholder={t("exceptionReason")} value={exc.reason} maxLength={2000} onChange={(e) => setExc((c) => ({ ...c, reason: e.target.value }))} />
              </div>
            ) : null}
            {(exc.on !== exception || exc.reason !== exceptionReason) ? (
              <Button size="sm" className="mt-2" disabled={pending || (exc.on && exc.reason.trim().length < 10)} onClick={() => withLock((l) => setQuotationExceptionAction(requestId, l, exc.on, exc.reason), tc("saved"))}>{tc("save")}</Button>
            ) : null}
          </div>
        ) : null}

      {editing ? (
        <QuotationDialog key={editing === "new" ? "new" : editing.id} quotation={editing === "new" ? null : editing} items={items} suppliers={suppliers} companyId={companyId}
          pending={pending} onClose={() => setEditing(null)}
          onSave={(payload) => withLock((l) => saveQuotationAction(requestId, l, payload), tc("saved"), () => setEditing(null))} />
      ) : null}

      <SelectDialog q={selecting} initialReason={selecting?.id === selectedId ? selectionReason : ""} pending={pending} onClose={() => setSelecting(null)}
        onConfirm={(reason) => selecting && withLock((l) => confirmSupplierAction(requestId, l, selecting.id, reason), t("selected"), () => setSelecting(null))} />
    </div>
  );
}

function SelectDialog({ q, initialReason, pending, onClose, onConfirm }: { q: Quotation | null; initialReason: string; pending: boolean; onClose: () => void; onConfirm: (r: string) => void }) {
  const t = useTranslations("quotation");
  const tc = useTranslations("common");
  const [reason, setReason] = useState(initialReason);
  return (
    <Dialog open={!!q} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t("confirmSelection")} description={q?.supplier?.name}>
        <Field label={t("selectionReason")} htmlFor="sel-reason">
          <Textarea id="sel-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>{tc("cancel")}</Button>
          <Button disabled={pending || reason.trim().length < 3} onClick={() => onConfirm(reason.trim())}>{tc("confirm")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function QuotationDialog({ quotation, items, suppliers, companyId, pending, onClose, onSave }: {
  quotation: Quotation | null; items: Item[]; suppliers: Supplier[]; companyId: string; pending: boolean; onClose: () => void; onSave: (p: unknown) => void;
}) {
  const t = useTranslations("quotation");
  const tf = useTranslations("form");
  const ts = useTranslations("supplier");
  const tc = useTranslations("common");
  const errorText = useErrorText();
  const [list, setList] = useState(suppliers);
  const [newSup, setNewSup] = useState<{ name: string; contact_name: string; phone: string } | null>(null);
  const [f, setF] = useState(() => ({
    supplier_id: quotation?.supplier_id ?? "", quotation_ref: quotation?.quotation_ref ?? "", quotation_date: quotation?.quotation_date ?? "",
    contact_info: quotation?.contact_info ?? "", delivery_lead_time: quotation?.delivery_lead_time ?? "", payment_terms: quotation?.payment_terms ?? "",
    warranty: quotation?.warranty ?? "", freight_cost: quotation?.freight_cost ?? "0", other_cost: quotation?.other_cost ?? "0", vat_rate: quotation?.vat_rate ?? "8",
    is_comparable: quotation?.is_comparable ?? true, notes: quotation?.notes ?? "",
    prices: Object.fromEntries(items.map((i) => [i.id, quotation?.items.find((x) => x.pr_item_id === i.id)?.unit_price ?? "0"])) as Record<string, string>,
  }));
  const num = (s: string) => s.replace(/[^\d.]/g, "");
  const set = (k: keyof typeof f, val: unknown) => setF((c) => ({ ...c, [k]: val }));
  let sub = BigInt(0);
  for (const i of items) { try { sub += lineSubtotal(i.quantity, f.prices[i.id] || 0); } catch { /* ignore */ } }
  const base = sub + BigInt(Math.round(Number(f.freight_cost || 0))) + BigInt(Math.round(Number(f.other_cost || 0)));
  let vat = BigInt(0); try { vat = vatAmount(base, f.vat_rate || 0); } catch { /* ignore */ }
  const [creating, setCreating] = useState(false);

  async function createSupplier() {
    if (!newSup || newSup.name.trim().length < 2) return;
    setCreating(true);
    const r = await upsertSupplierAction(companyId, null, { name: newSup.name.trim(), contact_name: newSup.contact_name, phone: newSup.phone });
    setCreating(false);
    if (!r.ok) { toast.error(errorText(r.error)); return; }
    setList((l) => [...l, { id: r.data, name: newSup.name.trim() }]);
    set("supplier_id", r.data);
    setNewSup(null);
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl" title={quotation ? t("editQuotation") : t("addSupplier")}>
        <div className="grid max-h-[70vh] gap-3 overflow-y-auto pr-1 sm:grid-cols-2">
          <Field label={t("supplier")} htmlFor="q-sup" className="sm:col-span-2">
            <div className="flex gap-2">
              <NativeSelect id="q-sup" value={f.supplier_id} onChange={(e) => set("supplier_id", e.target.value)}>
                <option value="">{tf("selectSupplier")}</option>
                {list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </NativeSelect>
              <Button type="button" variant="outline" onClick={() => setNewSup(newSup ? null : { name: "", contact_name: "", phone: "" })}><Plus />{t("newSupplier")}</Button>
            </div>
          </Field>
          {newSup ? (
            <div className="grid gap-2 rounded-md bg-subtle p-3 sm:col-span-2 sm:grid-cols-3">
              <Input aria-label={ts("name")} placeholder={ts("name")} value={newSup.name} onChange={(e) => setNewSup({ ...newSup, name: e.target.value })} />
              <Input aria-label={ts("contactName")} placeholder={ts("contactName")} value={newSup.contact_name} onChange={(e) => setNewSup({ ...newSup, contact_name: e.target.value })} />
              <div className="flex gap-2">
                <Input aria-label={ts("phone")} placeholder={ts("phone")} value={newSup.phone} onChange={(e) => setNewSup({ ...newSup, phone: e.target.value })} />
                <Button type="button" disabled={creating || newSup.name.trim().length < 2} onClick={createSupplier}>{tc("add")}</Button>
              </div>
            </div>
          ) : null}
          <Field label={t("quotationRef")} htmlFor="q-ref"><Input id="q-ref" value={f.quotation_ref} maxLength={100} onChange={(e) => set("quotation_ref", e.target.value)} /></Field>
          <Field label={t("quotationDate")} htmlFor="q-date"><Input id="q-date" type="date" value={f.quotation_date} onChange={(e) => set("quotation_date", e.target.value)} /></Field>
          <Field label={t("contact")} htmlFor="q-contact"><Input id="q-contact" value={f.contact_info} maxLength={300} onChange={(e) => set("contact_info", e.target.value)} /></Field>
          <Field label={t("leadTime")} htmlFor="q-lead"><Input id="q-lead" value={f.delivery_lead_time} maxLength={200} onChange={(e) => set("delivery_lead_time", e.target.value)} /></Field>
          <Field label={t("paymentTerms")} htmlFor="q-terms"><Input id="q-terms" value={f.payment_terms} maxLength={300} onChange={(e) => set("payment_terms", e.target.value)} /></Field>
          <Field label={t("warranty")} htmlFor="q-war"><Input id="q-war" value={f.warranty} maxLength={300} onChange={(e) => set("warranty", e.target.value)} /></Field>

          <div className="sm:col-span-2">
            <Label>{t("itemPrices")}</Label>
            <div className="mt-1 flex flex-col gap-1.5">
              {items.map((i) => (
                <div key={i.id} className="grid grid-cols-[1fr_7rem_9rem] items-center gap-2 text-sm">
                  <span className="truncate">{i.line_no}. {i.item_name} <span className="text-muted-foreground">({Number(i.quantity).toLocaleString()} {i.unit})</span></span>
                  <Input aria-label={`${tf("unitPrice")} ${i.item_name}`} inputMode="decimal" className="text-right" value={f.prices[i.id]} onChange={(e) => set("prices", { ...f.prices, [i.id]: num(e.target.value) })} />
                  <Money value={(() => { try { return lineSubtotal(i.quantity, f.prices[i.id] || 0).toString(); } catch { return "0"; } })()} unit={false} className="text-right" />
                </div>
              ))}
            </div>
          </div>
          <Field label={t("freight")} htmlFor="q-fr"><Input id="q-fr" inputMode="numeric" className="text-right" value={f.freight_cost} onChange={(e) => set("freight_cost", num(e.target.value))} /></Field>
          <Field label={t("otherCost")} htmlFor="q-oc"><Input id="q-oc" inputMode="numeric" className="text-right" value={f.other_cost} onChange={(e) => set("other_cost", num(e.target.value))} /></Field>
          <Field label={t("vatRate")} htmlFor="q-vat"><Input id="q-vat" inputMode="decimal" className="text-right" value={f.vat_rate} onChange={(e) => set("vat_rate", num(e.target.value))} /></Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={f.is_comparable} onChange={(e) => set("is_comparable", e.target.checked)} />{t("comparable")}</label>
          <Field label={tc("notes")} htmlFor="q-notes" className="sm:col-span-2"><Textarea id="q-notes" value={f.notes} maxLength={1000} onChange={(e) => set("notes", e.target.value)} /></Field>
          <dl className="grid grid-cols-3 gap-2 rounded-md bg-subtle p-3 text-sm sm:col-span-2">
            <div><dt className="text-xs text-muted-foreground">{t("subtotal")}</dt><dd><Money value={sub.toString()} /></dd></div>
            <div><dt className="text-xs text-muted-foreground">{t("vatAmount")}</dt><dd><Money value={vat.toString()} /></dd></div>
            <div><dt className="text-xs text-muted-foreground">{t("totalPayable")}</dt><dd className="font-semibold"><Money value={(base + vat).toString()} /></dd></div>
          </dl>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>{tc("cancel")}</Button>
          <Button disabled={pending || !f.supplier_id} onClick={() => onSave({
            ...(quotation ? { id: quotation.id } : {}), supplier_id: f.supplier_id, quotation_ref: f.quotation_ref, quotation_date: f.quotation_date,
            contact_info: f.contact_info, delivery_lead_time: f.delivery_lead_time, payment_terms: f.payment_terms, warranty: f.warranty,
            freight_cost: f.freight_cost || "0", other_cost: f.other_cost || "0", vat_rate: f.vat_rate || "0", is_comparable: f.is_comparable, notes: f.notes,
            items: items.map((i) => ({ pr_item_id: i.id, unit_price: f.prices[i.id] || "0" })),
          })}>{pending ? tc("saving") : tc("save")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
