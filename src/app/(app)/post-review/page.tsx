import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requirePerm } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { one } from "@/server/queries";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { TypeBadge } from "@/components/requests/badges";
import { Money, DateText } from "@/components/money";

const TONE = { pending: "amber", ok: "green", exception: "red" } as const;

export default async function PostReviewPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  await requirePerm("post_review.perform", "request.view_all");
  const t = await getTranslations("postReview");
  const tc = await getTranslations("catalog");
  const supabase = await createClient();
  let q = supabase.from("post_reviews")
    .select("id, status, result_note, reviewed_at, created_at, due_at, reviewer:profiles!post_reviews_reviewed_by_fkey(full_name), request:requests!post_reviews_request_id_fkey(id, request_no, title, request_type, total_amount, route_code)")
    .order("created_at", { ascending: false }).limit(300);
  if (sp.status && ["pending", "ok", "exception"].includes(sp.status)) q = q.eq("status", sp.status);
  const { data } = await q;
  const rows = (data ?? []).map((r) => ({ ...r, reviewer: one(r.reviewer as never) as { full_name: string } | null,
    request: one(r.request as never) as { id: string; request_no: string; title: string; request_type: string; total_amount: string; route_code: string | null } | null }));
  // Tom (2026-12-25): the reviewers check the documents, so list them with each request (open in a new tab)
  const reqIds = rows.map((r) => r.request?.id).filter((x): x is string => !!x);
  const { data: docs } = reqIds.length
    ? await supabase.from("documents").select("request_id, is_removed, versions:document_versions(id, original_filename, status)").in("request_id", reqIds)
    : { data: [] };
  const filesOf = (id: string) => (docs ?? []).filter((d) => d.request_id === id && !d.is_removed)
    .flatMap((d) => ((d.versions ?? []) as { id: string; original_filename: string; status: string }[]).filter((v) => v.status === "active"));
  const label = (s: string) => (s === "pending" ? t("pending") : s === "ok" ? t("ok") : t("exception"));
  return (
    <>
      <PageHeader title={t("title")} description={tc("postReviewDesc")} actions={
        <div className="flex gap-1 text-sm">
          {["", "pending", "ok", "exception"].map((s) => (
            <Link key={s} href={s ? `/post-review?status=${s}` : "/post-review"} className={`rounded-md px-2.5 py-1 ${(sp.status ?? "") === s ? "bg-selected font-medium text-primary" : "hover:bg-muted"}`}>{s ? label(s) : "∗"}</Link>
          ))}
        </div>} />
      <Card>
        {!rows.length ? <EmptyState title={t("empty")} /> : (
          <Table>
            <THead><TR><TH>{tc("request")}</TH><TH className="text-right">{/* amount */}</TH><TH>{t("documents")}</TH><TH>{t("result")}</TH><TH>{t("note")}</TH><TH>{t("reviewedBy")}</TH></TR></THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.id}>
                  <TD>{r.request ? <div className="flex items-start gap-2"><TypeBadge type={r.request.request_type} /><div><Link className="font-medium text-primary hover:underline" href={`/requests/${r.request.id}`}>{r.request.request_no}</Link><p className="max-w-72 truncate text-xs text-muted-foreground">{r.request.title}</p></div></div> : "—"}</TD>
                  <TD className="text-right">{r.request ? <Money value={r.request.total_amount} /> : null}</TD>
                  <TD className="max-w-72 text-xs">{r.request && filesOf(r.request.id).length ? (
                    <ul className="space-y-0.5">{filesOf(r.request.id).map((f) => (
                      <li key={f.id}><a className="text-primary hover:underline" href={`/api/documents/${f.id}/download?inline=1`} target="_blank" rel="noreferrer">{f.original_filename}</a></li>
                    ))}</ul>) : <span className="text-muted-foreground">{t("noDocuments")}</span>}</TD>
                  <TD><Badge tone={TONE[r.status as keyof typeof TONE] ?? "slate"}>{label(r.status)}</Badge>{r.status === "pending" && r.due_at ? <p className="mt-1 text-xs text-muted-foreground"><DateText value={r.due_at} /></p> : null}</TD>
                  <TD className="max-w-80 text-sm">{r.result_note ?? "—"}</TD>
                  <TD className="text-sm">{r.reviewer?.full_name ?? "—"}{r.reviewed_at ? <p className="text-xs text-muted-foreground"><DateText value={r.reviewed_at} time /></p> : null}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
