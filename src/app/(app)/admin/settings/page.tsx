import { getTranslations } from "next-intl/server";
import { requirePerm } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { getRefData } from "@/server/queries";
import { env } from "@/lib/env";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { DateText } from "@/components/money";
import { ActionButton, EntityDialog } from "@/components/admin/entity-dialog";
import { setCompanyPolicyAction, setSystemSettingAction, runEmailWorkerAction } from "@/server/actions/admin";

const STATUS_TONE = { pending: "amber", sending: "blue", sent: "green", failed: "red", dead: "red", suppressed: "slate" } as const;

export default async function SettingsPage() {
  await requirePerm("admin.settings");
  const t = await getTranslations("admin");
  const tc = await getTranslations("common");
  const ref = await getRefData();
  const supabase = await createClient();
  const [{ data: settings }, { data: outbox }] = await Promise.all([
    supabase.from("system_settings").select("key, value, description, updated_at").order("key"),
    supabase.from("email_outbox").select("id, recipient_email, event_type, status, retry_count, last_error, sent_at, created_at, provider").order("created_at", { ascending: false }).limit(50),
  ]);
  const provider = env().EMAIL_PROVIDER;
  return (
    <>
      <PageHeader title={t("settingsTitle")} />
      <div className="flex flex-col gap-4">
        <Card>
          <CardHeader><CardTitle>{t("settingsTitle")}</CardTitle></CardHeader>
          <CardContent>
            <Table className="text-sm">
              <THead><TR><TH>{t("setting")}</TH><TH>{t("value")}</TH><TH /></TR></THead>
              <TBody>
                {(settings ?? []).map((s) => (
                  <TR key={s.key}>
                    <TD><p className="font-mono text-xs">{s.key}</p><p className="text-xs text-muted-foreground">{s.description}</p></TD>
                    <TD className="font-mono text-xs">{JSON.stringify(s.value)}</TD>
                    <TD><EntityDialog mode="edit" title={s.key} action={async (v: { value: string }) => { "use server"; return setSystemSettingAction(s.key, v.value); }}
                      initial={{ value: JSON.stringify(s.value) }} fields={[{ name: "value", label: `${t("value")} (JSON)`, required: true, wide: true, hint: s.description ?? undefined }]} /></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>{t("companyPolicy")}</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-2">
            {ref.companies.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-sm">
                <span><span className="font-medium">{c.code}</span> · {t("allowQuotationException")}: {c.quotation_exception_enabled ? <Badge tone="amber">{tc("enabled")}</Badge> : <Badge tone="slate">{tc("disabled")}</Badge>}</span>
                <ActionButton label={c.quotation_exception_enabled ? tc("disabled") : tc("enabled")} action={setCompanyPolicyAction} args={[c.id, !c.quotation_exception_enabled]} confirmText="?" />
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">{t("outbox")} <Badge tone={provider === "mock" ? "amber" : "green"}>{t("emailProvider")}: {provider}</Badge></CardTitle>
            <ActionButton label={t("runWorker")} action={runEmailWorkerAction} args={[]} />
          </CardHeader>
          <CardContent>
            {provider === "mock" ? <Alert tone="warning" className="mb-3">{t("emailMock")}</Alert> : null}
            <Table className="text-sm">
              <THead><TR><TH>{tc("date")}</TH><TH>{t("recipient")}</TH><TH>{t("event")}</TH><TH>{tc("status")}</TH><TH>{t("retries")}</TH><TH>{t("error")}</TH></TR></THead>
              <TBody>
                {(outbox ?? []).map((o) => (
                  <TR key={o.id}>
                    <TD className="whitespace-nowrap"><DateText value={o.created_at} time /></TD>
                    <TD>{o.recipient_email}</TD>
                    <TD className="font-mono text-xs">{o.event_type}</TD>
                    <TD><Badge tone={STATUS_TONE[o.status as keyof typeof STATUS_TONE] ?? "slate"}>{o.status}</Badge>{o.provider ? <span className="ml-1 text-xs text-muted-foreground">{o.provider}</span> : null}</TD>
                    <TD className="tabular">{o.retry_count}</TD>
                    <TD className="max-w-64 truncate text-xs text-muted-foreground">{o.last_error ?? ""}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
