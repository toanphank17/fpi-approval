import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requirePerm } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { one } from "@/server/queries";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Money, DateText } from "@/components/money";

const TONE = { recorded: "amber", confirmed: "green", voided: "slate" } as const;

export default async function PaymentRecordsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  await requirePerm("payment.record", "payment.confirm", "request.view_all", "request.view_company");
  const t = await getTranslations("payments");
  const tc = await getTranslations("catalog");
  const tm = await getTranslations("paymentMethod");
  const supabase = await createClient();
  let q = supabase.from("payment_records")
    .select("id, amount, paid_at, method, bank_reference, status, recorded_at, confirmed_at, recorder:profiles!payment_records_recorded_by_fkey(full_name), confirmer:profiles!payment_records_confirmed_by_fkey(full_name), pay:payment_requests!payment_records_request_id_fkey(beneficiary_name, request:requests!payment_requests_request_id_fkey(id, request_no, title))")
    .order("recorded_at", { ascending: false }).limit(300);
  if (sp.status && ["recorded", "confirmed", "voided"].includes(sp.status)) q = q.eq("status", sp.status);
  const { data } = await q;
  // approved payment requests still to be (fully) paid: the place to start a record (Tom, 2026-12-25)
  const { data: open } = await supabase.from("requests")
    .select("id, request_no, title, total_amount, status, pay:payment_requests!payment_requests_request_id_fkey(beneficiary_name, records:payment_records!payment_records_request_id_fkey(amount, status))")
    .eq("request_type", "payment").in("status", ["approved", "in_execution"]).order("updated_at", { ascending: false }).limit(200);
  const awaiting = (open ?? []).map((r) => {
    const pay = one(r.pay as never) as { beneficiary_name: string | null; records: { amount: number | string; status: string }[] | null } | null;
    const paid = (pay?.records ?? []).filter((x) => x.status !== "voided").reduce((a, x) => a + BigInt(x.amount), BigInt(0));
    return { id: r.id, request_no: r.request_no, title: r.title, beneficiary: pay?.beneficiary_name ?? null, total: BigInt(r.total_amount ?? 0), paid };
  }).filter((r) => r.paid < r.total);
  const rows = (data ?? []).map((r) => {
    const pay = one(r.pay as never) as { beneficiary_name: string | null; request: unknown } | null;
    return { ...r, beneficiary: pay?.beneficiary_name, request: one(pay?.request as never) as { id: string; request_no: string; title: string } | null,
      recorder: one(r.recorder as never) as { full_name: string } | null, confirmer: one(r.confirmer as never) as { full_name: string } | null };
  });
  return (
    <>
      <PageHeader title={t("title")} description={tc("recordsDesc")} actions={
        <div className="flex gap-1 text-sm">
          {["", "recorded", "confirmed", "voided"].map((s) => (
            <Link key={s} href={s ? `/payment-records?status=${s}` : "/payment-records"} className={`rounded-md px-2.5 py-1 ${(sp.status ?? "") === s ? "bg-selected font-medium text-primary" : "hover:bg-muted"}`}>
              {s ? t(`status_${s}` as "status_recorded") : "∗"}
            </Link>
          ))}
        </div>} />
      <Card className="mb-4">
        <h2 className="border-b px-4 py-3 text-sm font-semibold">{t("awaitingTitle")}</h2>
        {!awaiting.length ? <EmptyState title={t("awaitingEmpty")} /> : (
          <Table>
            <THead><TR><TH>{tc("request")}</TH><TH className="text-right">{t("approvedAmount")}</TH><TH className="text-right">{t("recorded")}</TH><TH className="text-right">{t("remaining")}</TH><TH /></TR></THead>
            <TBody>
              {awaiting.map((r) => (
                <TR key={r.id}>
                  <TD><Link className="font-medium text-primary hover:underline" href={`/requests/${r.id}?tab=overview`}>{r.request_no}</Link><p className="max-w-64 truncate text-xs text-muted-foreground">{r.beneficiary ?? r.title}</p></TD>
                  <TD className="text-right"><Money value={r.total.toString()} /></TD>
                  <TD className="text-right"><Money value={r.paid.toString()} /></TD>
                  <TD className="text-right font-medium"><Money value={(r.total - r.paid).toString()} /></TD>
                  <TD className="text-right"><Link href={`/requests/${r.id}?tab=overview`} className="rounded-md border px-2.5 py-1 text-sm hover:bg-muted">{t("openToRecord")}</Link></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      <Card>
        {!rows.length ? <EmptyState title={t("empty")} /> : (
          <Table>
            <THead><TR><TH>{tc("request")}</TH><TH>{t("paidAt")}</TH><TH className="text-right">{t("amount")}</TH><TH>{t("method")}</TH><TH>{t("bankRef")}</TH><TH>{t("recordedBy")}</TH><TH>{t("confirmedBy")}</TH><TH /></TR></THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.id}>
                  <TD>{r.request ? <><Link className="font-medium text-primary hover:underline" href={`/requests/${r.request.id}`}>{r.request.request_no}</Link><p className="max-w-64 truncate text-xs text-muted-foreground">{r.beneficiary ?? r.request.title}</p></> : "—"}</TD>
                  <TD><DateText value={r.paid_at} /></TD>
                  <TD className="text-right"><Money value={r.amount} /></TD>
                  <TD>{tm(r.method as "cash")}</TD>
                  <TD>{r.bank_reference ?? "—"}</TD>
                  <TD className="text-sm">{r.recorder?.full_name}<p className="text-xs text-muted-foreground"><DateText value={r.recorded_at} time /></p></TD>
                  <TD className="text-sm">{r.confirmer?.full_name ?? "—"}{r.confirmed_at ? <p className="text-xs text-muted-foreground"><DateText value={r.confirmed_at} time /></p> : null}</TD>
                  <TD><Badge tone={TONE[r.status as keyof typeof TONE] ?? "slate"}>{t(`status_${r.status}` as "status_recorded")}</Badge></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </>
  );
}
