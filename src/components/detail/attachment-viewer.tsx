"use client";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Download, ExternalLink, FileText, Paperclip } from "lucide-react";
import type { Doc } from "@/server/request-bundle";
import { cn } from "@/lib/utils";

/**
 * Side-by-side preview of the request's attachments (Tom, 2026-12-24): approvers see quotations, invoices etc. next
 * to the form. Files are served through the same access-checked download route as the Documents tab.
 */
export function AttachmentViewer({ documents, categories }: {
  documents: Doc[]; categories: { code: string; name_vi: string; name_en: string }[];
}) {
  const t = useTranslations("documents");
  const locale = useLocale();
  const files = documents
    .filter((d) => !d.is_removed)
    .map((d) => ({ doc: d, v: d.versions.find((v) => v.status === "active") }))
    .filter((x): x is { doc: Doc; v: NonNullable<typeof x.v> } => !!x.v);
  const [sel, setSel] = useState(0);
  const cur = files[Math.min(sel, files.length - 1)];
  const nm = (code: string) => { const c = categories.find((x) => x.code === code); return c ? (locale === "vi" ? c.name_vi : c.name_en) : code; };

  if (!files.length) {
    return (
      <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-md border border-dashed text-sm text-muted-foreground">
        <Paperclip className="size-5" />{t("viewerEmpty")}
      </div>
    );
  }
  const url = `/api/documents/${cur.v.id}/download?inline=1`;
  const mime = cur.v.mime_type ?? "";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={t("viewerTitle")}>
        {files.map((f, i) => (
          <button key={f.v.id} type="button" role="tab" aria-selected={i === sel} onClick={() => setSel(i)}
            title={f.v.original_filename}
            className={cn("max-w-[220px] truncate rounded-md border px-2 py-1 text-left text-xs",
              i === sel ? "border-primary bg-primary/10 font-medium text-primary" : "bg-white hover:bg-muted")}>
            <span className="block truncate">{nm(f.doc.category)}</span>
            <span className="block truncate text-[11px] text-muted-foreground">{f.v.original_filename}</span>
          </button>
        ))}
      </div>
      <div className="flex items-center justify-end gap-3 text-xs">
        <a className="inline-flex items-center gap-1 text-primary hover:underline" href={url} target="_blank" rel="noopener"><ExternalLink className="size-3.5" />{t("openNewTab")}</a>
        <a className="inline-flex items-center gap-1 text-primary hover:underline" href={`/api/documents/${cur.v.id}/download`}><Download className="size-3.5" />{t("download")}</a>
      </div>
      <div className="h-[75vh] min-h-[420px] overflow-hidden rounded-md border bg-slate-100">
        {mime.startsWith("image/") ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={cur.v.id} src={url} alt={cur.v.original_filename} className="size-full object-contain" />
        ) : mime === "application/pdf" ? (
          <iframe key={cur.v.id} src={`${url}#view=FitH`} title={cur.v.original_filename} className="size-full bg-white" />
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground">
            <FileText className="size-8" />
            <p>{t("viewerNoPreview")}</p>
            <a className="text-primary hover:underline" href={`/api/documents/${cur.v.id}/download`}>{t("download")}</a>
          </div>
        )}
      </div>
    </div>
  );
}
