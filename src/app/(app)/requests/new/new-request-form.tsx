"use client";
import { useActionState, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { createRequestAction } from "@/server/actions/requests";
import { previewPurchaseExcelAction } from "@/server/actions/purchase-import";
import type { ImportPreview } from "@/server/import/purchase-import";
import { FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { useErrorText } from "@/components/use-error-text";
import { RequestNoCheck } from "@/components/request-no-check";

export function NewRequestForm({ type, options, noSuggest = {} }: { type: "purchase" | "payment"; options: { companyId: string; departmentId: string; label: string }[]; noSuggest?: Record<string, string> }) {
  const t = useTranslations("form");
  const tc = useTranslations("common");
  const tcl = useTranslations("classification");
  const [state, action, pending] = useActionState(createRequestAction, undefined);
  const [sel, setSel] = useState(0);
  const [cls, setCls] = useState("other");
  const errorText = useErrorText();
  const ti = useTranslations("import");
  const [title, setTitle] = useState("");
  // start from the next free number; it follows the classification until the user types their own
  const [no, setNo] = useState(noSuggest.other ?? "");
  const changeCls = (c: string) => { setCls(c); setNo((cur) => (!cur || Object.values(noSuggest).includes(cur) ? noSuggest[c] ?? cur : cur)); };
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [reading, startReading] = useTransition();
  const onExcel = (f: File | undefined) => startReading(async () => {
    setPreview(null); setPreviewErr(null);
    if (!f) return;
    const fd = new FormData(); fd.set("excel", f);
    const r = await previewPurchaseExcelAction(fd);
    if (!r.ok) { setPreviewErr(errorText(r.error)); return; }
    setPreview(r.data);
    // only what the file states clearly is filled in; the user still checks it
    if (r.data.purpose && !title) setTitle(r.data.purpose.slice(0, 200));
    if (r.data.classification) changeCls(r.data.classification);
    if (r.data.suggestedNo && (!no || Object.values(noSuggest).includes(no))) setNo(r.data.suggestedNo);
  });
  const o = options[sel];
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="type" value={type} />
      <input type="hidden" name="company" value={o?.companyId ?? ""} />
      <input type="hidden" name="department" value={o?.departmentId ?? ""} />
      {type === "purchase" ? (
        <div className="rounded-lg border border-dashed bg-emerald-50/40 p-3 text-sm">
          <label className="flex flex-wrap items-center gap-2" htmlFor="excel">
            <FileSpreadsheet className="size-4 text-emerald-700" /><span className="font-medium">{ti("title")}</span>
            <span className="text-xs text-muted-foreground">{ti("createHint")}</span>
          </label>
          <input id="excel" name="excel" type="file" accept=".xlsx" className="mt-2 block text-sm" onChange={(e) => onExcel(e.target.files?.[0])} />
          {reading ? <p className="mt-1 text-xs text-muted-foreground">{ti("working")}</p> : null}
          {previewErr ? <Alert tone="error" className="mt-2">{previewErr}</Alert> : null}
          {preview ? (
            <div className="mt-2 text-xs">
              <p>{ti("read", { items: preview.items.length, quotes: preview.quotes.length, total: Number(preview.itemsTotal).toLocaleString("vi-VN") })}</p>
              {preview.selected !== null ? <p>{ti("recommended", { name: preview.quotes[preview.selected].supplier_name })}</p> : null}
              {preview.requestNo ? <p className="text-muted-foreground">{ti("fileNo", { no: preview.requestNo })}</p> : null}
              {preview.warnings.length ? <ul className="mt-1 list-disc pl-5 text-amber-700">{preview.warnings.map((w) => {
                const [code, n] = w.split(":"); const key = `w.${code}` as "w.NO_ITEMS";
                return <li key={w}>{ti.has(key) ? ti(key, { n: n ?? "" }) : code}</li>;
              })}</ul> : null}
            </div>
          ) : null}
        </div>
      ) : null}
      <Field label={`${tc("company")} / ${tc("department")}`} htmlFor="unit" hint={t("departmentHint")}>
        <NativeSelect id="unit" value={sel} onChange={(e) => setSel(Number(e.target.value))} required>
          {options.map((x, i) => <option key={x.departmentId} value={i}>{x.label}</option>)}
        </NativeSelect>
      </Field>
      <Field label={t("title")} htmlFor="title">
        <Input id="title" name="title" required minLength={3} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label={t("classification")} htmlFor="classification" hint={t("classificationHint")}>
        <NativeSelect id="classification" name="classification" value={cls} onChange={(e) => changeCls(e.target.value)}>
          {(["steel", "carton", "subcontract_sewing", "other"] as const).map((c) => <option key={c} value={c}>{tcl(c)}</option>)}
        </NativeSelect>
      </Field>
      {type === "purchase" ? (
        <Field label={t("purchaseNo")} htmlFor="request_no" hint={t("purchaseNoHint", { example: noSuggest[cls] ?? "DNMH_261225_THEP_001" })}>
          <Input id="request_no" name="request_no" required autoComplete="off" className="font-mono uppercase" value={no} onChange={(e) => setNo(e.target.value)}
            pattern="[Dd][Nn][Mm][Hh]_[0-9]{6}_(THEP|THUNG|MAY|KHAC|thep|thung|may|khac)_[0-9]{3}" placeholder={noSuggest[cls] ?? "DNMH_YYMMDD_THEP_001"} />
          <RequestNoCheck value={no} onUse={setNo} />
        </Field>
      ) : null}
      {state && !state.ok ? <Alert tone="error">{errorText(state.error)}</Alert> : null}
      <div><Button type="submit" disabled={pending || !o}>{t("createDraft")}</Button></div>
    </form>
  );
}
