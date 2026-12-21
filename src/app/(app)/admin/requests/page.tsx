import { getTranslations } from "next-intl/server";
import { requirePerm } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/card";
import { Alert, EmptyState, PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { DateText } from "@/components/money";
import { StatusBadge, TypeBadge } from "@/components/requests/badges";
import { DeleteRequestButton } from "@/components/delete-request-button";
import { TestCasesButton } from "@/components/admin/test-cases-button";

type Row = { id: string; request_no: string; title: string; request_type: string; status: string; requester: string | null; company: string | null; created_at: string };

/** Super Admin clean-up: every request with a delete button. Shows no amounts or documents. */
export default async function AdminRequestsPage() {
  await requirePerm("admin.roles_admin");
  const t = await getTranslations("admin");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_list_requests");
  const rows = (data ?? []) as Row[];
  return (
    <>
      <PageHeader title={t("requestsTitle")} description={tc("results", { count: rows.length })} />
      <Alert tone="warning" className="mb-3">{t("requestsNote")}</Alert>
      <Card className="mb-3 p-4"><TestCasesButton /></Card>
      {error ? <Alert tone="error" className="mb-3">{error.message}</Alert> : null}
      <Card>
        {rows.length === 0 ? <EmptyState title={t("requestsEmpty")} /> : (
          <Table className="text-sm">
            <THead><TR><TH>{t("requestNo")}</TH><TH>{t("requestTitle")}</TH><TH>{t("requestStatus")}</TH><TH>{t("requestBy")}</TH><TH>{tc("date")}</TH><TH /></TR></THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.id}>
                  <TD className="whitespace-nowrap"><div className="flex items-center gap-2"><TypeBadge type={r.request_type} /><span className="font-medium">{r.request_no}</span></div></TD>
                  <TD className="max-w-xs truncate">{r.title}</TD>
                  <TD><StatusBadge status={r.status} /></TD>
                  <TD>{r.requester ?? "—"}<p className="text-xs text-muted-foreground">{r.company}</p></TD>
                  <TD className="whitespace-nowrap"><DateText value={r.created_at} /></TD>
                  <TD className="text-right"><DeleteRequestButton requestId={r.id} requestNo={r.request_no} askReason={r.status !== "draft"} compact /></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
