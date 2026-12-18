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

export default async function QuotationsPage() {
  await requirePerm("request.create", "request.view_company", "request.view_all");
  const t = await getTranslations("catalog");
  const tq = await getTranslations("quotation");
  const tn = await getTranslations("nav");
  const supabase = await createClient();
  const { data } = await supabase.from("supplier_quotations")
    .select("id, quotation_ref, quotation_date, total_payable, vat_rate, is_comparable, created_at, supplier:suppliers(name), pr:purchase_requests!supplier_quotations_request_id_fkey(selected_quotation_id, request:requests!purchase_requests_request_id_fkey(id, request_no, title, status))")
    .order("created_at", { ascending: false }).limit(300);
  const rows = (data ?? []).map((q) => ({ ...q, supplier: one(q.supplier as never) as { name: string } | null, pr: one(q.pr as never) as { selected_quotation_id: string | null; request: unknown } | null }))
    .map((q) => ({ ...q, request: one(q.pr?.request as never) as { id: string; request_no: string; title: string; status: string } | null }));
  return (
    <>
      <PageHeader title={tn("quotations")} description={t("quotationsDesc")} />
      <Card>
        {!rows.length ? <EmptyState title={tq("empty")} /> : (
          <Table>
            <THead><TR><TH>{t("request")}</TH><TH>{tq("supplier")}</TH><TH>{tq("quotationRef")}</TH><TH>{tq("quotationDate")}</TH><TH className="text-right">{tq("totalPayable")}</TH><TH /></TR></THead>
            <TBody>
              {rows.map((q) => (
                <TR key={q.id}>
                  <TD>{q.request ? <><Link className="font-medium text-primary hover:underline" href={`/requests/${q.request.id}`}>{q.request.request_no}</Link><p className="max-w-72 truncate text-xs text-muted-foreground">{q.request.title}</p></> : "—"}</TD>
                  <TD className="font-medium">{q.supplier?.name}</TD>
                  <TD>{q.quotation_ref ?? "—"}</TD>
                  <TD><DateText value={q.quotation_date} /></TD>
                  <TD className="text-right"><Money value={q.total_payable} /></TD>
                  <TD><div className="flex flex-wrap gap-1">
                    {q.pr?.selected_quotation_id === q.id ? <Badge tone="emerald">{t("selected")}</Badge> : null}
                    {!q.is_comparable ? <Badge tone="slate">{tq("notComparable")}</Badge> : null}
                    {q.request ? <StatusBadge status={q.request.status} /> : null}
                  </div></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
