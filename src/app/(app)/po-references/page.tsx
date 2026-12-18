import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requirePerm } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { one } from "@/server/queries";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { StatusBadge } from "@/components/requests/badges";
import { Money, DateText } from "@/components/money";

export default async function PoReferencesPage() {
  await requirePerm("purchase.record_execution", "request.view_company", "request.view_all");
  const t = await getTranslations("catalog");
  const tn = await getTranslations("nav");
  const tf = await getTranslations("form");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const { data: reqs } = await supabase.from("requests")
    .select("id, request_no, title, status, total_amount, pr:purchase_requests!purchase_requests_request_id_fkey(po_reference, execution_recorded_at)")
    .eq("request_type", "purchase").in("status", ["approved", "in_execution", "completed"]).order("approved_at", { ascending: false }).limit(300);
  const ids = (reqs ?? []).map((r) => r.id);
  const { data: pays } = ids.length
    ? await supabase.from("payment_requests").select("related_purchase_request_id, request:requests!payment_requests_request_id_fkey(status, total_amount)").in("related_purchase_request_id", ids)
    : { data: [] };
  const requested = new Map<string, bigint>();
  for (const p of pays ?? []) {
    const r = one(p.request as never) as { status: string; total_amount: string } | null;
    if (!r || ["draft", "rejected"].includes(r.status) || !p.related_purchase_request_id) continue;
    requested.set(p.related_purchase_request_id, (requested.get(p.related_purchase_request_id) ?? BigInt(0)) + BigInt(r.total_amount));
  }
  return (
    <>
      <PageHeader title={tn("poReferences")} description={t("poDesc")} />
      <Card>
        {!reqs?.length ? <EmptyState title={tc("noResults")} /> : (
          <Table>
            <THead><TR><TH>{t("request")}</TH><TH>{tf("poReference")}</TH><TH className="text-right">{tf("approvedAmount")}</TH><TH className="text-right">{t("linkedPayments")}</TH><TH>{tc("status")}</TH></TR></THead>
            <TBody>
              {reqs.map((r) => {
                const pr = one(r.pr as never) as { po_reference: string | null; execution_recorded_at: string | null } | null;
                return (
                  <TR key={r.id}>
                    <TD><Link className="font-medium text-primary hover:underline" href={`/requests/${r.id}`}>{r.request_no}</Link><p className="max-w-72 truncate text-xs text-muted-foreground">{r.title}</p></TD>
                    <TD>{pr?.po_reference ? <><span className="font-medium">{pr.po_reference}</span><p className="text-xs text-muted-foreground"><DateText value={pr.execution_recorded_at} /></p></> : <Badge tone="amber">{t("poMissing")}</Badge>}</TD>
                    <TD className="text-right"><Money value={r.total_amount} /></TD>
                    <TD className="text-right"><Money value={(requested.get(r.id) ?? BigInt(0)).toString()} /></TD>
                    <TD><StatusBadge status={r.status} /></TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
