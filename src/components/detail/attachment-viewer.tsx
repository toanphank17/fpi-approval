"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Download, ExternalLink, FileText, Paperclip } from "lucide-react";
import type { Doc } from "@/server/request-bundle";
import { cn } from "@/lib/utils";
import { ZoomFit } from "@/components/zoom-fit";

/**
 * Side-by-side preview of the request's attachments (Tom, 2026-12-24): approvers see quotations, invoices etc. next
 * to the form. Files are served through the same access-checked download route as the Documents tab.
 */
type File = { key: string; name: string; url: string; download: string; mime: string; group: string | null };
const fromDocs = (docs: Doc[], group: string | null): File[] => docs
  .filter((d) => !d.is_removed)
  .map((d) => d.versions.find((v) => v.status === "active"))
  .filter((v): v is NonNullable<typeof v> => !!v)
  .map((v) => ({ key: v.id, name: v.original_filename, url: `/api/documents/${v.id}/download?inline=1`, download: `/api/documents/${v.id}/download`, mime: v.mime_type ?? "", group }));

export function AttachmentViewer({ documents, linked = [] }: {
  documents: Doc[]; categories?: { code: string; name_vi: string; name_en: string }[];
  /** linked ĐNMH of a ĐNTT: their form and attachments (Tom, 2026-12-31) */
  linked?: { id: string; label: string; formName: string; documents: Doc[] }[];
}) {
  const t = useTranslations("documents");
  const files: File[] = [
    ...fromDocs(documents, null),
    ...linked.flatMap((l) => [
      { key: `form-${l.id}`, name: l.formName, url: `/api/requests/${l.id}/pdf?kind=form`, download: `/api/requests/${l.id}/pdf?kind=form`, mime: "application/pdf", group: l.label },
      ...fromDocs(l.documents, l.label),
    ]),
  ];
  const [sel, setSel] = useState(0);
  const cur = files[Math.min(sel, files.length - 1)];

  if (!files.length) {
    return (
      <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-md border border-dashed text-sm text-muted-foreground">
        <Paperclip className="size-5" />{t("viewerEmpty")}
      </div>
    );
  }
  const url = cur.url;
  const mime = cur.mime;
  const groups = Array.from(new Set(files.map((f) => f.group)));
  return (
    <div className="flex flex-col gap-2">
      {groups.map((g) => (
        <div key={g ?? "own"} className="flex flex-col gap-1">
          {g ? <p className="text-xs font-semibold text-muted-foreground">{g}</p> : null}
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={g ?? t("viewerTitle")}>
            {files.map((f, i) => f.group !== g ? null : (
              <button key={f.key} type="button" role="tab" aria-selected={i === sel} onClick={() => setSel(i)} title={f.name}
                className={cn("max-w-[220px] truncate rounded-md border px-2 py-1 text-left text-xs",
                  i === sel ? "border-primary bg-primary/10 font-medium text-primary" : "bg-white hover:bg-muted")}>
                <span className="block truncate">{f.name}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="flex items-center justify-end gap-3 text-xs">
        <a className="inline-flex items-center gap-1 text-primary hover:underline" href={url} target="_blank" rel="noopener"><ExternalLink className="size-3.5" />{t("openNewTab")}</a>
        <a className="inline-flex items-center gap-1 text-primary hover:underline" href={cur.download}><Download className="size-3.5" />{t("download")}</a>
      </div>
      <div className="h-[75vh] min-h-[420px] overflow-hidden rounded-md border bg-slate-100">
        {mime.startsWith("image/") ? (
          <ZoomFit key={cur.key} paperWidth={null} className="size-full" label={cur.name}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={cur.name} className="w-full object-contain" />
          </ZoomFit>
        ) : mime === "application/pdf" ? (
          <iframe key={cur.key} src={`${url}#view=FitH`} title={cur.name} className="size-full bg-white" />
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground">
            <FileText className="size-8" />
            <p>{t("viewerNoPreview")}</p>
            <a className="text-primary hover:underline" href={cur.download}>{t("download")}</a>
          </div>
        )}
      </div>
    </div>
  );
}
