import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { Clock } from "lucide-react";
import { requireSession } from "@/server/session";
import { getInbox, one, pick } from "@/server/queries";
import { requesterName } from "@/lib/requester-name";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { RouteBadge, TypeBadge } from "@/components/requests/badges";
import { Money, DateText } from "@/components/money";
import { buttonVariants } from "@/components/ui/button";

export default async function InboxPage() {
  await requireSession();
  const t = await getTranslations("inbox");
  const tc = await getTranslations("common");
  const locale = await getLocale();
  const items = await getInbox();
  const kind = (k: string) => t(`kind_${k}` as "kind_approval");
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      <Card>
        {!items.length ? <EmptyState title={t("empty")} /> : (
          <>
            <div className="hidden md:block">
              <Table>
                <THead><TR>
                  <TH>{tc("type")}</TH><TH>{tc("details")}</TH><TH>{t("stage")}</TH><TH className="text-right">{tc("amount")}</TH>
                  <TH>{tc("requester")}</TH><TH>{t("received")}</TH><TH>{t("due")}</TH><TH />
                </TR></THead>
                <TBody>
                  {items.map((i) => {
                    const r = i.request!;
                    return (
                      <TR key={i.kind + i.task_id} className={i.is_overdue ? "bg-red-50/60" : undefined}>
                        <TD><div className="flex flex-col items-start gap-1"><TypeBadge type={r.request_type} /><Badge tone={i.kind === "approval" ? "emerald" : "blue"}>{kind(i.kind)}</Badge></div></TD>
                        <TD className="max-w-80">
                          <Link href={`/requests/${r.id}`} className="font-medium text-primary hover:underline">{r.request_no}</Link>
                          <p className="truncate text-sm">{r.title}</p>
                          <p className="text-xs text-muted-foreground">{pick(one(r.company), locale)}</p>
                        </TD>
                        <TD><span className="text-sm">{locale === "vi" ? i.stage_name_vi : i.stage_name_en}</span><div className="mt-1"><RouteBadge route={r.route_code} /></div></TD>
                        <TD className="text-right"><Money value={r.total_amount} className="font-medium" /></TD>
                        <TD className="text-sm">{requesterName(r)}</TD>
                        <TD className="text-sm"><DateText value={i.created_at} time /></TD>
                        <TD className="text-sm">{i.due_at ? <span className={i.is_overdue ? "flex items-center gap-1 font-medium text-red-700" : ""}>{i.is_overdue ? <Clock className="size-3.5" /> : null}<DateText value={i.due_at} time />{i.is_overdue ? ` · ${t("overdue")}` : ""}</span> : "—"}</TD>
                        <TD><Link href={`/requests/${r.id}`} className={buttonVariants({ size: "sm" })}>{t("open")}</Link></TD>
                      </TR>
                    );
                  })}
                </TBody>
              </Table>
            </div>
            <ul className="divide-y divide-border md:hidden">
              {items.map((i) => {
                const r = i.request!;
                return (
                  <li key={i.kind + i.task_id}>
                    <Link href={`/requests/${r.id}`} className="block px-4 py-3 active:bg-subtle">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2"><TypeBadge type={r.request_type} /><span className="text-sm font-semibold text-primary">{r.request_no}</span></span>
                        <Money value={r.total_amount} className="text-sm font-semibold" />
                      </div>
                      <p className="mt-1 truncate text-sm">{r.title}</p>
                      <p className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                        {kind(i.kind)} · {locale === "vi" ? i.stage_name_vi : i.stage_name_en}
                        {i.is_overdue ? <span className="font-medium text-red-700">· {t("overdue")}</span> : null}
                      </p>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>
    </>
  );
}
