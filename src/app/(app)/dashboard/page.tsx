import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { AlertTriangle, CheckCircle2, Clock, Inbox, Plus, Send, Undo2, XCircle } from "lucide-react";
import { requireSession, hasPerm } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { getInbox, getRefData, one, pick } from "@/server/queries";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { buttonVariants } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { TypeBadge } from "@/components/requests/badges";
import { Money, DateText } from "@/components/money";
import { StatusChart, TrendChart } from "@/components/dashboard/charts";
import { cn } from "@/lib/utils";

const PERIODS = { "1m": 1, "3m": 3, "6m": 6, "12m": 12 } as const;
const STATUSES = ["draft", "in_review", "pending_approval", "returned", "approved", "in_execution", "completed", "rejected"] as const;

function monthKey(d: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit" }).format(d).slice(0, 7);
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ period?: string; company?: string }> }) {
  const sp = await searchParams;
  const session = await requireSession();
  const t = await getTranslations("dashboard");
  const ts = await getTranslations("status");
  const tc = await getTranslations("common");
  const ta = await getTranslations("decision");
  const locale = await getLocale();
  const period = (sp.period && sp.period in PERIODS ? sp.period : "6m") as keyof typeof PERIODS;
  const months = PERIODS[period];
  const from = new Date();
  from.setMonth(from.getMonth() - months + 1, 1);
  from.setHours(0, 0, 0, 0);
  const supabase = await createClient();
  const ref = await getRefData();
  const companyFilter = sp.company && /^[0-9a-f-]{36}$/.test(sp.company) ? sp.company : null;

  let q = supabase.from("requests").select("id, request_type, status, total_amount, created_at, requester_id, company_id").gte("created_at", from.toISOString()).limit(10000);
  if (companyFilter) q = q.eq("company_id", companyFilter);
  const [{ data: rows }, inbox, { data: activity }] = await Promise.all([
    q,
    getInbox(),
    supabase.from("approval_actions").select("id, action, created_at, comment, request:requests!approval_actions_request_id_fkey(id, request_no, title, request_type), actor:profiles!approval_actions_actor_id_fkey(full_name), stage:workflow_stages(name_vi, name_en)")
      .order("created_at", { ascending: false }).limit(8),
  ]);
  const list = rows ?? [];
  const mine = list.filter((r) => r.requester_id === session.userId);
  const scope = hasPerm(session, "request.view_all") || session.roles.some((r) => r.code !== "requester") ? list : mine;
  const count = (s: string[]) => scope.filter((r) => s.includes(r.status)).length;
  const sum = (type: string) => scope.filter((r) => r.request_type === type && !["draft", "rejected"].includes(r.status)).reduce((a, r) => a + BigInt(r.total_amount), BigInt(0));
  const overdue = inbox.filter((i) => i.is_overdue).length;

  const metrics = [
    { key: "awaitingMe", value: inbox.length, icon: Inbox, href: "/inbox", tone: "text-primary" },
    { key: "mySubmitted", value: mine.filter((r) => r.status !== "draft").length, icon: Send, href: "/requests?scope=mine", tone: "text-slate-700" },
    { key: "approved", value: count(["approved", "in_execution", "completed"]), icon: CheckCircle2, href: "/requests?status=approved", tone: "text-green-700" },
    { key: "returned", value: count(["returned"]), icon: Undo2, href: "/requests?status=returned", tone: "text-amber-700" },
    { key: "rejected", value: count(["rejected"]), icon: XCircle, href: "/requests?status=rejected", tone: "text-red-700" },
    { key: "overdue", value: overdue, icon: AlertTriangle, href: "/inbox", tone: overdue ? "text-red-700" : "text-slate-700" },
  ] as const;

  const statusData = STATUSES.map((s) => ({ status: s, label: ts(s), count: scope.filter((r) => r.status === s).length })).filter((d) => d.count > 0);
  const monthsList: string[] = [];
  for (let i = 0; i < months; i++) { const d = new Date(from); d.setMonth(from.getMonth() + i); monthsList.push(monthKey(d)); }
  const trend = monthsList.map((m) => ({
    month: m.slice(5) + "/" + m.slice(2, 4),
    purchase: Number(scope.filter((r) => r.request_type === "purchase" && r.status !== "draft" && monthKey(new Date(r.created_at)) === m).reduce((a, r) => a + Number(r.total_amount), 0)),
    payment: Number(scope.filter((r) => r.request_type === "payment" && r.status !== "draft" && monthKey(new Date(r.created_at)) === m).reduce((a, r) => a + Number(r.total_amount), 0)),
  }));
  const canCreate = hasPerm(session, "request.create");
  const visibleCompanies = ref.companies.filter((c) => session.memberships.some((m) => m.companyId === c.id) || hasPerm(session, "request.view_all"));

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{t("greeting", { name: session.fullName })}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">{t("scopeNote")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form className="flex items-center gap-2" action="/dashboard">
            <NativeSelect name="period" defaultValue={period} aria-label={t("period")} className="w-36">
              {Object.keys(PERIODS).map((p) => <option key={p} value={p}>{t(`period_${p}` as "period_1m")}</option>)}
            </NativeSelect>
            {visibleCompanies.length > 1 ? (
              <NativeSelect name="company" defaultValue={companyFilter ?? ""} aria-label={tc("company")} className="w-44">
                <option value="">{tc("all")}</option>
                {visibleCompanies.map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}
              </NativeSelect>
            ) : null}
            <button className={buttonVariants({ variant: "outline", size: "sm" })} type="submit">{tc("filter")}</button>
          </form>
          {canCreate ? <>
            <Link className={buttonVariants({ size: "sm" })} href="/requests/new?type=purchase"><Plus />{t("newPurchase")}</Link>
            <Link className={buttonVariants({ size: "sm", variant: "subtle" })} href="/requests/new?type=payment"><Plus />{t("newPayment")}</Link>
          </> : null}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {metrics.map((m) => (
          <Link key={m.key} href={m.href} className="rounded-lg border border-border bg-card p-4 transition-colors hover:border-accent hover:bg-subtle">
            <div className="flex items-center justify-between text-xs text-muted-foreground">{t(m.key)}<m.icon className={cn("size-4", m.tone)} aria-hidden /></div>
            <p className="mt-2 text-2xl font-semibold tabular">{m.value}</p>
          </Link>
        ))}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-border bg-card p-4"><p className="text-xs text-muted-foreground">{t("purchaseValue")}</p><Money value={sum("purchase").toString()} className="mt-1 block text-xl font-semibold" /></div>
        <div className="rounded-lg border border-border bg-card p-4"><p className="text-xs text-muted-foreground">{t("paymentValue")}</p><Money value={sum("payment").toString()} className="mt-1 block text-xl font-semibold" /></div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card><CardHeader><CardTitle>{t("monthlyTrend")}</CardTitle></CardHeader><CardContent><TrendChart data={trend} /></CardContent></Card>
        <Card><CardHeader><CardTitle>{t("statusDistribution")}</CardTitle></CardHeader><CardContent><StatusChart data={statusData} /></CardContent></Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>{t("pendingTasks")}</CardTitle><Link href="/inbox" className="text-xs text-primary hover:underline">{t("viewInbox")}</Link></CardHeader>
          <CardContent className="p-0">
            {inbox.length ? (
              <ul className="divide-y divide-border">
                {inbox.slice(0, 6).map((i) => (
                  <li key={i.task_id + i.kind}>
                    <Link href={`/requests/${i.request_id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-subtle">
                      <TypeBadge type={i.request!.request_type} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{i.request!.request_no} · {i.request!.title}</p>
                        <p className="text-xs text-muted-foreground">{locale === "vi" ? i.stage_name_vi : i.stage_name_en}</p>
                      </div>
                      <Money value={i.request!.total_amount} className="text-sm" />
                      {i.is_overdue ? <Clock className="size-4 text-red-600" aria-label={t("overdue")} /> : null}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t("noTasks")}</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>{t("recentActivity")}</CardTitle></CardHeader>
          <CardContent className="p-0">
            {activity?.length ? (
              <ul className="divide-y divide-border">
                {activity.map((a) => {
                  const req = one(a.request as never) as { id: string; request_no: string; title: string; request_type: string } | null;
                  const actor = one(a.actor as never) as { full_name: string } | null;
                  const stage = one(a.stage as never) as { name_vi: string; name_en: string } | null;
                  return (
                    <li key={a.id}>
                      <Link href={req ? `/requests/${req.id}` : "#"} className="flex items-start gap-3 px-4 py-3 hover:bg-subtle">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm"><span className="font-medium">{actor?.full_name}</span> · {ta.has(a.action as "approve") ? ta(a.action as "approve") : a.action} · {req?.request_no}</p>
                          <p className="truncate text-xs text-muted-foreground">{[stage ? pick(stage, locale) : null, a.comment].filter(Boolean).join(" — ")}</p>
                        </div>
                        <span className="text-xs text-muted-foreground"><DateText value={a.created_at} time /></span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t("noActivity")}</p>}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
