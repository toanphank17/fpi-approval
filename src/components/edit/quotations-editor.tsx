"use client";
import { useCallback, useEffect, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cellInput, EditCell, Head, Lbl, Val } from "@/components/sheet";
import { Textarea } from "@/components/ui/input";
import { Money } from "@/components/money";
import type { Quotation } from "@/server/request-bundle";
import { saveQuotationSheetAction, setQuotationExceptionAction } from "@/server/actions/requests";
import { useErrorText } from "@/components/use-error-text";
import { useEditorBus } from "./editor-bus";
import { useAutosave } from "./use-autosave";
import { SaveIndicator } from "./save-indicator";

type Supplier = { id: string; name: string };

type Row = { key: string; id: string; supplier_name: string; total: string; delivery: string; note: string };
type Sheet = { rows: Row[]; selected: number | null; reason: string };

const digits = (s: string) => s.replace(/[^\d]/g, "");
const fmt = (s: string) => (s ? Number(s).toLocaleString("vi-VN") : "");
const MIN_COLS = 3;
const MAX_COLS = 10;
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random()));

/**
 * Section 3 of the purchase form: the quotation comparison, typed straight into the cells like the Excel template.
 * Saved automatically together with the rest of the form; a supplier name not yet in the list is added to it.
 */
export function QuotationsEditor({ requestId, quotations, suppliers, selectedId, selectionReason, confirmedAt, exception, exceptionReason,
  exceptionAllowed, canEdit, canException, threshold, minBelow, minAtOrAbove }: {
  requestId: string; companyId: string; items: unknown[]; quotations: Quotation[]; suppliers: Supplier[]; selectedId: string | null; selectionReason: string;
  confirmedAt: string | null; exception: boolean; exceptionReason: string; exceptionAllowed: boolean; canEdit: boolean; canException: boolean;
  threshold: string; minBelow: number; minAtOrAbove: number;
}) {
  const t = useTranslations("quotation");
  const tc = useTranslations("common");
  const errorText = useErrorText();
  const router = useRouter();
  const bus = useEditorBus();
  const [pending, start] = useTransition();
  const [exc, setExc] = useState({ on: exception, reason: exceptionReason });

  const toRow = (q: Quotation): Row => ({
    key: q.id, id: q.id, supplier_name: q.supplier?.name ?? "", total: String(Math.round(Number(q.total_payable)) || ""),
    delivery: q.delivery_lead_time ?? "", note: [q.payment_terms ? `TT: ${q.payment_terms}` : "", q.notes ?? ""].filter(Boolean).join(" · "),
  });
  const blank = (): Row => ({ key: newKey(), id: "", supplier_name: "", total: "", delivery: "", note: "" });
  const [sheet, setSheet] = useState<Sheet>(() => {
    const rows = quotations.map(toRow);
    while (rows.length < MIN_COLS) rows.push(blank());
    const sel = quotations.findIndex((q) => q.id === selectedId);
    return { rows, selected: sel >= 0 ? sel : null, reason: selectionReason };
  });

  const [dups, setDups] = useState<string[]>([]);
  const save = useCallback(async (lock: number, v: Sheet) => {
    const r = await saveQuotationSheetAction(requestId, lock, {
      rows: v.rows.map((x) => ({ id: x.id, supplier_name: x.supplier_name, total: x.total, delivery: x.delivery, note: x.note })),
      selected: v.selected !== null && v.rows[v.selected]?.supplier_name.trim() ? v.selected : null, reason: v.reason,
    });
    if (!r.ok) return r;
    // adopt the ids the server gave each column (matched by column key, so a column added or removed meanwhile
    // cannot take another column's id), so later saves update the same quotation instead of re-creating it
    const byKey = new Map(v.rows.map((x, i) => [x.key, r.data.ids[i] ?? ""]));
    setSheet((cur) => ({ ...cur, rows: cur.rows.map((row) => {
      const id = byKey.get(row.key);
      return id === undefined || row.id === id ? row : { ...row, id };
    }) }));
    setDups((r.data.dups ?? []).map((i) => v.rows[i]?.key).filter((k): k is string => !!k));
    router.refresh();
    return { ok: true as const, data: r.data.lock };
  }, [requestId, router]);
  const auto = useAutosave(sheet, 0, save, canEdit, 1500, bus);
  useEffect(() => bus.register({ flush: auto.flush, getLock: auto.getLock }), [bus, auto.flush, auto.getLock]);

  const removeCol = (i: number) => setSheet((c) => {
    if (c.rows.length <= MIN_COLS) return c;
    const selected = c.selected === null || c.selected === i ? null : c.selected > i ? c.selected - 1 : c.selected;
    return { ...c, rows: c.rows.filter((_, j) => j !== i), selected };
  });
  const setRow = (i: number, patch: Partial<Row>) => setSheet((c) => ({ ...c, rows: c.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  const filled = sheet.rows.map((r, i) => ({ r, i })).filter(({ r }) => r.supplier_name.trim());
  const sel = sheet.selected !== null ? sheet.rows[sheet.selected] : undefined;
  const selTotal = sel && sel.supplier_name.trim() ? sel.total : "";
  const basis = BigInt(selTotal || filled.reduce((m, { r }) => (Number(r.total || 0) > Number(m) ? r.total : m), "0") || "0");
  const required = basis >= BigInt(threshold) ? minAtOrAbove : minBelow;
  const comparable = filled.filter(({ r }) => Number(r.total || 0) > 0).length;
  const cols = sheet.rows.length;
  const dis = !canEdit;

  const exceptionSave = () => start(async () => {
    const lock = await bus.flushAll();
    if (lock === null) { toast.error(errorText({ code: "SAVE_FIRST" })); return; }
    const r = await bus.withLock(async (l) => {
      const x = await setQuotationExceptionAction(requestId, l, exc.on, exc.reason);
      return x.ok ? { ok: true as const, data: x.data as number } : x;
    });
    if (!r.ok) { toast.error(errorText((r as { error: { code: string } }).error)); return; }
    toast.success(tc("saved"));
    router.refresh();
  });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-end"><SaveIndicator state={auto.state} savedAt={auto.savedAt} error={auto.error} /></div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] table-fixed border-collapse">
          <colgroup><col className="w-[22%]" />{sheet.rows.map((_, i) => <col key={i} />)}</colgroup>
          <thead><tr><Head vi="Tiêu chí / Criteria" />{sheet.rows.map((r, i) => (
            <th key={r.key} scope="col" className="relative break-words border border-slate-400 bg-slate-200 px-4 py-1 text-center text-[11px] font-bold leading-tight">
              Nhà cung cấp {i + 1}<span className="block font-semibold">Supplier {i + 1}</span>
              {canEdit && cols > MIN_COLS ? (
                <button type="button" className="absolute right-0.5 top-0.5 rounded p-0.5 text-slate-500 hover:bg-red-50 hover:text-red-600"
                  aria-label={t("removeColumn", { n: i + 1 })} title={t("removeColumn", { n: i + 1 })} onClick={() => removeCol(i)}><X className="size-3.5" /></button>
              ) : null}
            </th>))}</tr></thead>
          <tbody>
            <tr><Lbl vi="Tên nhà cung cấp" en="Supplier name" />{sheet.rows.map((r, i) => (
              <EditCell key={r.key} className={dups.includes(r.key) ? "bg-red-50" : sheet.selected === i && r.supplier_name.trim() ? "bg-emerald-50" : undefined}>
                <input className={cellInput} title={dups.includes(r.key) ? t("duplicate") : undefined} list="fpi-suppliers" aria-label={`Tên nhà cung cấp ${i + 1}`} disabled={dis} maxLength={200}
                  value={r.supplier_name} onChange={(e) => setRow(i, { supplier_name: e.target.value })} />
              </EditCell>))}</tr>
            <tr><Lbl vi="Tổng thanh toán (VND)" en="Total payable" />{sheet.rows.map((r, i) => (
              <EditCell key={r.key}><input className={`${cellInput} text-right tabular-nums`} inputMode="numeric" aria-label={`Tổng thanh toán ${i + 1}`} disabled={dis}
                value={fmt(r.total)} onChange={(e) => setRow(i, { total: digits(e.target.value).slice(0, 15) })} /></EditCell>))}</tr>
            <tr><Lbl vi="Ngày dự kiến giao" en="Expected delivery date" />{sheet.rows.map((r, i) => (
              <EditCell key={r.key}><input className={cellInput} aria-label={`Ngày dự kiến giao ${i + 1}`} disabled={dis} maxLength={200} placeholder={dis ? "" : "VD: 3 ngày"}
                value={r.delivery} onChange={(e) => setRow(i, { delivery: e.target.value })} /></EditCell>))}</tr>
            <tr><Lbl vi="Ghi chú" en="Note" />{sheet.rows.map((r, i) => (
              <EditCell key={r.key}><input className={cellInput} aria-label={`Ghi chú ${i + 1}`} disabled={dis} maxLength={1000} placeholder={dis ? "" : "VD: Công nợ 30 ngày"}
                value={r.note} onChange={(e) => setRow(i, { note: e.target.value })} /></EditCell>))}</tr>
            <tr><Val colSpan={cols + 1} className="text-xs italic">So sánh tối thiểu 2 báo giá dưới 50 triệu hoặc 3 báo giá từ 50 triệu.<br />Compare at least 2 quotes below VND 50m or 3 quotes from VND 50m.
              <span className={comparable >= required || exc.on ? "ml-2 not-italic font-semibold text-emerald-700" : "ml-2 not-italic font-semibold text-amber-700"}>({t("count", { count: comparable, required })})</span>
              {canEdit && cols < MAX_COLS ? <button type="button" className="ml-3 inline-flex items-center gap-1 not-italic text-emerald-700 hover:underline" onClick={() => setSheet((c) => ({ ...c, rows: [...c.rows, blank()] }))}><Plus className="size-3.5" />{t("addColumn")}</button> : null}
            </Val></tr>
            <tr><Lbl vi="Nhà cung cấp đề xuất" en="Recommended supplier" htmlFor="q-selected" />
              <EditCell colSpan={cols}>
                <select id="q-selected" className={cellInput} disabled={dis} value={sheet.selected ?? ""}
                  onChange={(e) => setSheet((c) => ({ ...c, selected: e.target.value === "" ? null : Number(e.target.value) }))}>
                  <option value="">{dis ? "" : t("chooseRecommended")}</option>
                  {filled.map(({ r, i }) => <option key={i} value={i}>{`Nhà cung cấp ${i + 1} / Supplier ${i + 1}: ${r.supplier_name}`}</option>)}
                </select>
              </EditCell></tr>
            <tr><Lbl vi="Lý do lựa chọn /" en="Reason for selection" htmlFor="q-reason" />
              <EditCell colSpan={cols}><input id="q-reason" className={cellInput} disabled={dis} maxLength={1000} value={sheet.reason}
                onChange={(e) => setSheet((c) => ({ ...c, reason: e.target.value }))} /></EditCell></tr>
            <tr><Lbl vi="Tổng tiền thanh toán /" en="Total payment (selected supplier)" /><Val colSpan={cols} className="text-right font-bold tabular-nums">{selTotal ? <Money value={selTotal} /> : null}</Val></tr>
          </tbody>
        </table>
        {dups.length ? <p className="mt-1 text-xs text-red-700">{t("duplicate")}</p> : null}
        <datalist id="fpi-suppliers">{suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist>
      </div>
      {confirmedAt && sheet.selected !== null ? <p className="text-xs text-green-700">✓ {t("confirmedBy", { time: new Date(confirmedAt).toLocaleString() })}</p>
        : canEdit ? <p className="text-xs text-amber-700">{t("selectHint")}</p> : null}
      <p className="text-xs text-muted-foreground">{t("attachmentHint")}</p>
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
              <Button size="sm" className="mt-2" disabled={pending || (exc.on && exc.reason.trim().length < 10)} onClick={exceptionSave}>{tc("save")}</Button>
            ) : null}
          </div>
        ) : null}
    </div>
  );
}
