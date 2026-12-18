import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { Download, Lock } from "lucide-react";
import { requireSession } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { getRefData, one, pick } from "@/server/queries";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Input, NativeSelect } from "@/components/ui/input";
import { Button, buttonVariants } from "@/components/ui/button";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { DateText } from "@/components/money";
import { formatFileSize } from "@/lib/domain/format";

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<{ q?: string; category?: string; approved?: string }> }) {
  const sp = await searchParams;
  await requireSession();
  const t = await getTranslations("documents");
  const tc = await getTranslations("catalog");
  const tcom = await getTranslations("common");
  const locale = await getLocale();
  const ref = await getRefData();
  const approved = sp.approved === "1";
  const supabase = await createClient();
  let q = supabase.from("document_versions")
    .select("id, version_no, original_filename, mime_type, file_size, uploaded_at, is_locked, request_revision, doc:documents!inner(id, category, is_removed, request:requests!inner(id, request_no, title, status)), uploader:profiles!document_versions_uploaded_by_fkey(full_name)")
    .eq("status", "active").eq("doc.is_removed", false).order("uploaded_at", { ascending: false }).limit(300);
  if (sp.q) q = q.ilike("original_filename", `%${sp.q.replace(/[%_\\]/g, "")}%`);
  if (sp.category && /^[a-z_]+$/.test(sp.category)) q = q.eq("doc.category", sp.category);
  if (approved) q = q.eq("is_locked", true).in("doc.request.status", ["approved", "in_execution", "completed"]);
  const { data } = await q;
  const rows = (data ?? []).map((v) => {
    const doc = one(v.doc as never) as { id: string; category: string; request: unknown } | null;
    return { ...v, category: doc?.category ?? "other", request: one(doc?.request as never) as { id: string; request_no: string; title: string; status: string } | null, uploader: one(v.uploader as never) as { full_name: string } | null };
  });
  const catName = (code: string) => pick(ref.categories.find((c) => c.code === code), locale);
  return (
    <>
      <PageHeader title={approved ? t("approvedTitle") : t("center")} description={approved ? tc("approvedDesc") : tc("documentsDesc")} />
      <Card>
        <form className="flex flex-wrap items-end gap-2 border-b border-border p-3" action="/documents">
          {approved ? <input type="hidden" name="approved" value="1" /> : null}
          <Input name="q" defaultValue={sp.q} placeholder={tc("searchFile")} aria-label={tc("searchFile")} className="w-60" />
          <NativeSelect name="category" defaultValue={sp.category ?? ""} aria-label={t("category")} className="w-56">
            <option value="">{tcom("all")}</option>
            {ref.categories.map((c) => <option key={c.code} value={c.code}>{pick(c, locale)}</option>)}
          </NativeSelect>
          <Button type="submit" variant="outline" size="sm">{tcom("filter")}</Button>
        </form>
        {!rows.length ? <EmptyState title={t("empty")} /> : (
          <Table>
            <THead><TR><TH>{t("file")}</TH><TH>{t("category")}</TH><TH>{t("request")}</TH><TH>{t("version")}</TH><TH>{t("size")}</TH><TH>{t("uploadedBy")}</TH><TH /></TR></THead>
            <TBody>
              {rows.map((v) => (
                <TR key={v.id}>
                  <TD className="max-w-72"><span className="flex items-center gap-1 truncate font-medium">{v.is_locked ? <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label={t("locked")} /> : null}{v.original_filename}</span></TD>
                  <TD><Badge tone="emerald">{catName(v.category)}</Badge></TD>
                  <TD>{v.request ? <Link href={`/requests/${v.request.id}`} className="text-primary hover:underline">{v.request.request_no}</Link> : "—"}</TD>
                  <TD>v{v.version_no} · rev {v.request_revision}</TD>
                  <TD className="tabular">{formatFileSize(v.file_size)}</TD>
                  <TD className="text-sm">{v.uploader?.full_name}<p className="text-xs text-muted-foreground"><DateText value={v.uploaded_at} time /></p></TD>
                  <TD><a className={buttonVariants({ size: "sm", variant: "ghost" })} href={`/api/documents/${v.id}/download`}><Download />{tcom("download")}</a></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
