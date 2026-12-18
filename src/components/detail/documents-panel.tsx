"use client";
import { useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Download, Eye, FileText, Lock, LockOpen, Trash2, Upload, History } from "lucide-react";
import type { Doc } from "@/server/request-bundle";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DateText } from "@/components/money";
import { formatFileSize } from "@/lib/domain/format";
import { uploadFile, ALLOWED_MIME, MAX_FILE_SIZE } from "@/components/upload-client";
import { removeDocumentAction } from "@/server/actions/documents";
import { useErrorText } from "@/components/use-error-text";
import { cn } from "@/lib/utils";

export function DocumentsPanel({ requestId, documents, categories, canUpload, canReplace, onlyCategories }: {
  requestId: string; documents: Doc[]; categories: { code: string; name_vi: string; name_en: string }[];
  canUpload: boolean; canReplace: boolean; onlyCategories?: string[];
}) {
  const t = useTranslations("documents");
  const tc = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const errorText = useErrorText();
  const cats = onlyCategories ? categories.filter((c) => onlyCategories.includes(c.code)) : categories;
  const [category, setCategory] = useState(cats.find((c) => c.code === "supplier_quotation")?.code ?? cats[0]?.code ?? "other");
  const [progress, setProgress] = useState<{ name: string; pct: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<{ url: string; mime: string; name: string } | null>(null);
  const [historyDoc, setHistoryDoc] = useState<Doc | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const [replaceTarget, setReplaceTarget] = useState<Doc | null>(null);
  const nm = (code: string) => { const c = categories.find((x) => x.code === code); return c ? (locale === "vi" ? c.name_vi : c.name_en) : code; };
  const visible = documents.filter((d) => !d.is_removed && d.versions.some((v) => v.status === "active"));

  async function handleFiles(files: FileList | File[], documentId?: string, cat?: string) {
    for (const f of Array.from(files)) {
      if (f.size > MAX_FILE_SIZE) { toast.error(t("tooLarge", { name: f.name })); continue; }
      if (!ALLOWED_MIME.includes(f.type)) { toast.error(t("badType", { name: f.name })); continue; }
      setProgress({ name: f.name, pct: 0 });
      const r = await uploadFile({ requestId, file: f, category: cat ?? category, documentId, onProgress: (pct) => setProgress({ name: f.name, pct }) });
      setProgress(null);
      if (!r.ok) toast.error(`${f.name}: ${errorText(r.error)}`);
      else toast.success(t("uploadDone", { name: f.name }));
    }
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3">
      {canUpload ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground sm:w-64">{t("category")}
            <NativeSelect value={category} onChange={(e) => setCategory(e.target.value)}>
              {cats.map((c) => <option key={c.code} value={c.code}>{nm(c.code)}</option>)}
            </NativeSelect>
          </label>
          <div
            role="button" tabIndex={0} aria-label={t("dropzone")}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") input.current?.click(); }}
            onClick={() => input.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); void handleFiles(e.dataTransfer.files); }}
            className={cn("flex flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-border px-4 py-5 text-center text-sm hover:border-accent hover:bg-subtle/50", dragging && "border-accent bg-subtle")}>
            <Upload className="size-5 text-primary" aria-hidden />
            <span>{t("dropzone")}</span>
            <span className="text-xs text-muted-foreground">{t("allowed")}</span>
          </div>
          <input ref={input} type="file" multiple className="hidden" accept={ALLOWED_MIME.join(",")} onChange={(e) => { if (e.target.files) void handleFiles(e.target.files); e.target.value = ""; }} />
        </div>
      ) : null}
      <input ref={replaceInput} type="file" className="hidden" accept={ALLOWED_MIME.join(",")}
        onChange={(e) => { if (e.target.files && replaceTarget) void handleFiles(e.target.files, replaceTarget.id, replaceTarget.category); e.target.value = ""; setReplaceTarget(null); }} />
      {progress ? (
        <div className="rounded-md border border-border p-2 text-xs" role="status">
          {progress.pct < 100 ? t("uploading", { name: progress.name, pct: progress.pct }) : t("verifying")}
          <div className="mt-1 h-1.5 overflow-hidden rounded bg-muted"><div className="h-full bg-accent transition-all" style={{ width: `${progress.pct}%` }} /></div>
        </div>
      ) : null}
      {visible.length === 0 ? <p className="text-sm text-muted-foreground">{t("empty")}</p> : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {visible.map((d) => {
            const v = d.versions.find((x) => x.status === "active")!;
            const previewable = v.mime_type === "application/pdf" || v.mime_type.startsWith("image/");
            return (
              <li key={d.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
                <FileText className="hidden size-5 shrink-0 text-muted-foreground sm:block" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{v.original_filename}</p>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <Badge tone="emerald">{nm(d.category)}</Badge>
                    <span>v{v.version_no}</span><span>{formatFileSize(v.file_size)}</span>
                    <span>{v.uploader?.full_name}</span><DateText value={v.uploaded_at} time />
                    {v.is_locked ? <span className="inline-flex items-center gap-0.5"><Lock className="size-3" />{t("locked")}</span> : <span className="inline-flex items-center gap-0.5"><LockOpen className="size-3" />{t("unlocked")}</span>}
                    <span className="font-mono" title={v.sha256}>{v.sha256.slice(0, 12)}…</span>
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  {previewable ? <Button size="sm" variant="ghost" onClick={() => setPreview({ url: `/api/documents/${v.id}/download?inline=1`, mime: v.mime_type, name: v.original_filename })}><Eye />{t("preview")}</Button> : null}
                  <Button size="sm" variant="ghost" asChild><a href={`/api/documents/${v.id}/download`}><Download />{tc("download")}</a></Button>
                  {d.versions.length > 1 ? <Button size="sm" variant="ghost" onClick={() => setHistoryDoc(d)}><History />{t("versions")}</Button> : null}
                  {canReplace ? <Button size="sm" variant="outline" onClick={() => { setReplaceTarget(d); replaceInput.current?.click(); }}>{t("replace")}</Button> : null}
                  {canReplace && !d.versions.some((x) => x.is_locked) ? (
                    <Button size="sm" variant="ghost" aria-label={t("removeDoc")} title={t("removeDoc")} onClick={async () => {
                      const r = await removeDocumentAction(d.id, requestId);
                      if (!r.ok) toast.error(errorText(r.error)); else router.refresh();
                    }}><Trash2 /></Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Dialog open={!!preview} onOpenChange={(o) => !o && setPreview(null)}>
        {preview ? (
          <DialogContent title={preview.name} className="max-w-4xl">
            {preview.mime === "application/pdf"
              ? <iframe src={preview.url} title={preview.name} className="h-[70vh] w-full rounded border border-border" />
              // eslint-disable-next-line @next/next/no-img-element
              : <img src={preview.url} alt={preview.name} className="mx-auto max-h-[70vh] object-contain" />}
          </DialogContent>
        ) : null}
      </Dialog>
      <Dialog open={!!historyDoc} onOpenChange={(o) => !o && setHistoryDoc(null)}>
        {historyDoc ? (
          <DialogContent title={t("versions")} className="max-w-2xl">
            <ul className="divide-y divide-border text-sm">
              {historyDoc.versions.map((v) => (
                <li key={v.id} className="flex items-center gap-2 py-2">
                  <span className="w-8 font-medium">v{v.version_no}</span>
                  <span className="min-w-0 flex-1 truncate">{v.original_filename}<span className="block text-xs text-muted-foreground">{v.uploader?.full_name} · <DateText value={v.uploaded_at} time /> · {v.status}</span></span>
                  {v.is_locked ? <Lock className="size-3.5 text-muted-foreground" /> : null}
                  {v.status !== "pending" && v.status !== "rejected" ? <a className="text-primary hover:underline" href={`/api/documents/${v.id}/download`}>{tc("download")}</a> : null}
                </li>
              ))}
            </ul>
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}
