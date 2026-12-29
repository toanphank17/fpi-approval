"use client";
import { useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/misc";
import { importPurchaseExcelAction } from "@/server/actions/purchase-import";
import { useErrorText } from "@/components/use-error-text";
import { useEditorBus } from "./editor-bus";

/** "Điền từ file Excel" on a draft ĐNMH (Tom, 2026-12-29): replaces items and quotation table with the file's content. */
export function ImportExcelButton({ requestId }: { requestId: string }) {
  const t = useTranslations("import");
  const errorText = useErrorText();
  const bus = useEditorBus();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = () => start(async () => {
    if (!file) return;
    setErr(null);
    await bus.flushAll(); // save what was typed first, so the import works on the latest version
    const fd = new FormData();
    fd.set("excel", file);
    const r = await importPurchaseExcelAction(requestId, fd);
    if (!r.ok) { setErr(errorText(r.error)); return; }
    const q = new URLSearchParams({ imported: "1" });
    if (r.data.warnings.length) q.set("w", r.data.warnings.join(","));
    if (r.data.requestNo) q.set("no", r.data.requestNo);
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full reload on purpose
    window.location.assign(`/requests/${requestId}/edit?${q}`); // reload: the editors start again from the saved data
  });
  return (
    <div className="rounded-lg border border-dashed bg-white p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <FileSpreadsheet className="size-4 text-emerald-700" />
        <span className="font-medium">{t("title")}</span>
        <span className="text-xs text-muted-foreground">{t("hint")}</span>
        <input ref={input} type="file" accept=".xlsx" className="hidden" data-testid="import-excel-input"
          onChange={(e) => { setFile(e.target.files?.[0] ?? null); setErr(null); }} />
        <Button type="button" size="sm" variant="outline" onClick={() => input.current?.click()} disabled={pending}>{t("choose")}</Button>
      </div>
      {file ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-xs">{file.name}</span>
          <span className="text-xs text-amber-700">{t("replaceWarning")}</span>
          <Button type="button" size="sm" onClick={run} disabled={pending}>{pending ? t("working") : t("apply")}</Button>
        </div>
      ) : null}
      {err ? <Alert tone="error" className="mt-2">{err}</Alert> : null}
    </div>
  );
}

/** Result banner after an import: what was filled, and what to check by hand. */
export function ImportResult({ warnings, requestNo }: { warnings: string[]; requestNo: string | null }) {
  const t = useTranslations("import");
  const line = (w: string) => {
    const [code, arg] = w.split(":");
    const key = `w.${code}` as "w.NO_ITEMS";
    return t.has(key) ? t(key, { n: arg ?? "" }) : code;
  };
  const failed = warnings.includes("FILE_UNREADABLE") || warnings.includes("IMPORT_FAILED");
  return (
    <Alert tone={warnings.length ? "warning" : "success"} className="mb-3">
      <p className="font-medium">{failed ? t("w.IMPORT_FAILED") : t("done")}</p>
      {!failed && !warnings.includes("FILE_NOT_ATTACHED") ? <p>{t("attached")}</p> : null}
      {requestNo ? <p>{t("noChanged", { no: requestNo })}</p> : null}
      {warnings.length ? <ul className="mt-1 list-disc pl-5">{warnings.map((w) => <li key={w}>{line(w)}</li>)}</ul> : null}
      <p className="mt-1 text-xs">{t("checkHint")}</p>
    </Alert>
  );
}
