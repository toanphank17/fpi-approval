import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requirePerm } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, PageHeader } from "@/components/ui/misc";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/ui/pagination";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { DateText } from "@/components/money";

const PAGE = 50;

function diff(oldV: Record<string, unknown> | null, newV: Record<string, unknown> | null) {
  const keys = Array.from(new Set([...Object.keys(oldV ?? {}), ...Object.keys(newV ?? {})])).filter((k) => !["updated_at", "lock_version"].includes(k));
  return keys.filter((k) => JSON.stringify(oldV?.[k]) !== JSON.stringify(newV?.[k])).slice(0, 8)
    .map((k) => `${k}: ${oldV && k in oldV ? JSON.stringify(oldV[k]) : "∅"} → ${newV && k in newV ? JSON.stringify(newV[k]) : "∅"}`);
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ page?: string; entity?: string; action?: string; request?: string; from?: string; to?: string }> }) {
  const sp = await searchParams;
  await requirePerm("audit.view");
  const t = await getTranslations("admin");
  const tc = await getTranslations("common");
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await createClient();
  let q = supabase.from("audit_logs").select("id, occurred_at, action, entity_type, entity_id, request_id, request_revision, stage_key, old_values, new_values, correlation_id, actor_id", { count: "estimated" })
    .order("occurred_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  if (sp.entity && /^[a-z_]+$/.test(sp.entity)) q = q.eq("entity_type", sp.entity);
  if (sp.action && /^[a-z_.]+$/.test(sp.action)) q = q.ilike("action", `%${sp.action}%`);
  if (sp.request && /^[0-9a-f-]{36}$/.test(sp.request)) q = q.eq("request_id", sp.request);
  if (sp.from && /^\d{4}-\d{2}-\d{2}$/.test(sp.from)) q = q.gte("occurred_at", `${sp.from}T00:00:00+07:00`);
  if (sp.to && /^\d{4}-\d{2}-\d{2}$/.test(sp.to)) q = q.lte("occurred_at", `${sp.to}T23:59:59+07:00`);
  const { data, count, error } = await q;
  const actorIds = Array.from(new Set((data ?? []).map((a) => a.actor_id).filter(Boolean))) as string[];
  const { data: actors } = actorIds.length ? await supabase.from("profiles").select("id, full_name").in("id", actorIds) : { data: [] };
  const actorName = (id: string | null) => (id ? actors?.find((p) => p.id === id)?.full_name ?? id.slice(0, 8) : "system");
  return (
    <>
      <PageHeader title={t("auditTitle")} description={tc("results", { count: count ?? 0 })} />
      <Alert tone="info" className="mb-3">{t("auditNote")}</Alert>
      <Card>
        <form className="flex flex-wrap items-end gap-2 border-b border-border p-3" action="/admin/audit">
          <Input name="entity" defaultValue={sp.entity} placeholder={t("entity")} aria-label={t("entity")} className="w-40" />
          <Input name="action" defaultValue={sp.action} placeholder={t("action")} aria-label={t("action")} className="w-40" />
          <Input name="from" type="date" defaultValue={sp.from} aria-label={tc("from")} className="w-40" />
          <Input name="to" type="date" defaultValue={sp.to} aria-label={tc("to")} className="w-40" />
          {sp.request ? <input type="hidden" name="request" value={sp.request} /> : null}
          <Button type="submit" variant="outline" size="sm">{tc("filter")}</Button>
        </form>
        {error ? <Alert tone="error" className="m-3">{error.message}</Alert> : null}
        <Table className="text-sm">
          <THead><TR><TH>{tc("date")}</TH><TH>{t("actor")}</TH><TH>{t("action")}</TH><TH>{t("entity")}</TH><TH>{t("changes")}</TH></TR></THead>
          <TBody>
            {(data ?? []).map((a) => (
              <TR key={a.id}>
                <TD className="whitespace-nowrap align-top"><DateText value={a.occurred_at} time /></TD>
                <TD className="align-top">{actorName(a.actor_id)}</TD>
                <TD className="align-top"><Badge tone="slate">{a.action}</Badge></TD>
                <TD className="align-top">
                  {a.entity_type}
                  {a.request_id ? <p className="text-xs"><Link className="text-primary hover:underline" href={`/requests/${a.request_id}`}>→ request</Link>{a.request_revision !== null ? ` · rev ${a.request_revision}` : ""}{a.stage_key ? ` · ${a.stage_key}` : ""}</p> : null}
                  {a.correlation_id ? <p className="font-mono text-[10px] text-muted-foreground" title={t("correlation")}>{String(a.correlation_id).slice(0, 8)}</p> : null}
                </TD>
                <TD className="max-w-md align-top"><ul className="font-mono text-[11px] text-muted-foreground">{diff(a.old_values as never, a.new_values as never).map((d, i) => <li key={i} className="truncate">{d}</li>)}</ul></TD>
              </TR>
            ))}
          </TBody>
        </Table>
        <Pagination page={page} pageCount={Math.max(1, Math.ceil((count ?? 0) / PAGE))} params={sp as Record<string, string>} basePath="/admin/audit" />
      </Card>
    </>
  );
}
