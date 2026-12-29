import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Download, Plus } from "lucide-react";
import { requireSession, hasPerm } from "@/server/session";
import { listRequests, getRefData, type ListFilters } from "@/server/queries";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { buttonVariants } from "@/components/ui/button";
import { Pagination } from "@/components/ui/pagination";
import { RequestTable } from "@/components/requests/request-table";
import { RequestFilters } from "@/components/requests/filters";

export default async function RequestsPage({ searchParams }: { searchParams: Promise<ListFilters & Record<string, string>> }) {
  const sp = await searchParams;
  const session = await requireSession();
  const t = await getTranslations("requests");
  const tc = await getTranslations("common");
  const [{ rows, count, page, pageCount }, ref] = await Promise.all([listRequests(sp, session.userId), getRefData()]);
  const supabase = await createClient();
  const { data: saved } = await supabase.from("saved_filters").select("id, name, filters").eq("scope", "requests").order("name");
  const title = sp.scope === "mine" ? t("mine") : sp.type === "purchase" ? t("purchaseTitle") : sp.type === "payment" ? t("paymentTitle") : t("title");
  const canCreate = hasPerm(session, "request.create");
  const exportQs = new URLSearchParams(Object.entries(sp).filter(([k, v]) => typeof v === "string" && k !== "page") as [string, string][]).toString();
  return (
    <>
      <PageHeader title={title} description={tc("results", { count })} actions={<>
        {hasPerm(session, "request.export") ? <a className={buttonVariants({ variant: "outline", size: "sm" })} href={`/api/export/requests?${exportQs}`}><Download />{tc("export")}</a> : null}
        {canCreate && sp.type !== "payment" ? <Link className={buttonVariants({ size: "sm" })} href="/requests/new?type=purchase"><Plus />{t("newPurchase")}</Link> : null}
        {canCreate && sp.type !== "purchase" ? <Link className={buttonVariants({ size: "sm", variant: sp.type === "payment" ? "default" : "subtle" })} href="/requests/new?type=payment"><Plus />{t("newPayment")}</Link> : null}
      </>} />
      <Card>
        <RequestFilters companies={ref.companies} departments={ref.departments} savedFilters={(saved ?? []) as never} />
        <RequestTable rows={rows} showType={!sp.type} currentUserId={session.userId} />
        <Pagination page={page} pageCount={pageCount} params={sp as Record<string, string>} basePath="/requests" />
      </Card>
    </>
  );
}
