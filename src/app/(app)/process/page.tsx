import { getTranslations } from "next-intl/server";
import { ArrowRight, Bell, CalendarDays, EyeOff, FileCheck2 } from "lucide-react";
import { requireSession } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { one } from "@/server/queries";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/misc";
import { cn } from "@/lib/utils";

type Stage = { version_id: string; seq: number; name_vi: string; name_en: string; stage_kind: string; is_enabled: boolean; hide_in_print?: boolean; role: { code: string } | { code: string }[] | null };
type Step = { vi: string; en: string; kind: "start" | "review" | "approval" | "execute" | "check" | "notify" | "paper"; hidden?: boolean; cc?: boolean };

const ROUTE_WHEN: Record<string, { vi: string; en: string }> = {
  S: { vi: "Thép, thùng carton, may gia công – mọi giá trị", en: "Steel, carton, subcontracted sewing – any amount" },
  A: { vi: "Mua thường, dưới 50 triệu VND (gồm VAT)", en: "Routine, below VND 50M (VAT inclusive)" },
  B: { vi: "Mua thường, từ 50 triệu VND trở lên (gồm VAT)", en: "Routine, VND 50M and above (VAT inclusive)" },
};
const ROUTE_TONE: Record<string, string> = { S: "bg-violet-50 border-violet-200", A: "bg-sky-50 border-sky-200", B: "bg-amber-50 border-amber-200" };
const KIND_TONE: Record<Step["kind"], string> = {
  start: "border-slate-300 bg-white", review: "border-sky-300 bg-sky-50", approval: "border-emerald-400 bg-emerald-50",
  execute: "border-slate-300 bg-slate-50 border-dashed", check: "border-orange-300 bg-orange-50",
  notify: "border-sky-300 bg-white border-dashed", paper: "border-orange-300 bg-white border-dashed",
};
const FPI_CC_ROLES = new Set(["fpi_director"]);

/** Live map of the active approval routes (read from the workflow configuration, so it always matches the system). */
export default async function ProcessPage() {
  await requireSession();
  const t = await getTranslations("process");
  const supabase = await createClient();
  const [{ data: templates }, { data: versions }] = await Promise.all([
    supabase.from("workflow_templates").select("id, code, request_type, route_code").order("code"),
    supabase.from("workflow_versions").select("id, template_id, post_review_enabled").eq("status", "active"),
  ]);
  const versionIds = (versions ?? []).map((v) => v.id);
  const { data: stages } = versionIds.length
    ? await supabase.from("workflow_stages").select("*, role:roles(code)").in("version_id", versionIds).order("seq")
    : { data: [] };

  const routeSteps = (templateId: string, type: string, code: string): Step[] => {
    const v = (versions ?? []).find((x) => x.template_id === templateId);
    if (!v) return [];
    const st = ((stages ?? []) as Stage[]).filter((s) => s.version_id === v.id && s.is_enabled).sort((a, b) => a.seq - b.seq);
    const steps: Step[] = st.map((s) => {
      const code = one(s.role)?.code ?? "";
      if (s.stage_kind === "submission") return { vi: "Người đề nghị", en: "Requester", kind: "start" };
      if (code === "fpi_team") return { vi: s.name_vi, en: s.name_en, kind: s.stage_kind === "review" ? "check" : "approval" };
      return { vi: s.name_vi, en: s.name_en, kind: s.stage_kind === "review" ? "review" : "approval",
        hidden: !!s.hide_in_print, cc: FPI_CC_ROLES.has(code) };
    });
    if (v.post_review_enabled && type === "purchase") {
      // Tom (2026-12-25): after approval, FC, CFO, Ms Thùy or the CEO checks that the documents are complete
      steps.push({ vi: "FC check", en: "FC check (on paper)", kind: "paper" });
      return steps;
    }
    if (v.post_review_enabled) {
      steps.push(type === "payment" ? { vi: "Thanh toán", en: "Payment", kind: "execute" } : { vi: "Đặt hàng (PO)", en: "Purchase order", kind: "execute" });
      steps.push({ vi: "FPI (FC) kiểm tra", en: "FPI (FC) check", kind: "check", cc: true });
      return steps;
    }
    // after the CFO (and Ms Thùy), the CEO is informed; the final FC check is done on the paper copy
    if (code === "PR_A" && !st.some((s) => one(s.role)?.code === "fpi_team")) {
      steps.push({ vi: "Thông báo FPI", en: "Notice to FPI", kind: "notify" });
    } else if (code === "PAY_S" && !st.some((s) => one(s.role)?.code === "cfo")) {
      steps.push({ vi: "Thông báo CFO, GĐ Lại Mai Thùy, Mr Lu", en: "Notice to the CFO and the CEO", kind: "notify" });
    } else if (st.some((s) => one(s.role)?.code === "cfo")) {
      const thuyApproves = st.some((s) => ["ceo_approver", "dp_director"].includes(one(s.role)?.code ?? ""));
      steps.push({ vi: thuyApproves ? "Thông báo CEO (Mr Lu)" : "Thông báo CEO (Mr Lu, GĐ Lại Mai Thùy)", en: "Notice to the CEO", kind: "notify" });
    }
    steps.push({ vi: "FC check", en: "FC check (on paper)", kind: "paper" });
    return steps;
  };

  const section = (type: "purchase" | "payment") => {
    const list = (templates ?? []).filter((x) => x.request_type === type).sort((a, b) => "SAB".indexOf(a.route_code) - "SAB".indexOf(b.route_code));
    return (
      <Card key={type}>
        <CardHeader><CardTitle>{t(`title_${type}`)}</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3">
          {list.map((tpl) => {
            const steps = routeSteps(tpl.id, type, tpl.code);
            return (
              <div key={tpl.id} className={cn("rounded-lg border p-3", ROUTE_TONE[tpl.route_code])}>
                <div className="mb-2 flex flex-wrap items-baseline gap-2">
                  <span className="grid size-7 place-items-center rounded-md bg-white text-sm font-bold shadow-sm">{tpl.route_code}</span>
                  <span className="text-sm font-semibold">{ROUTE_WHEN[tpl.route_code]?.vi}</span>
                  <span className="text-xs text-muted-foreground">{ROUTE_WHEN[tpl.route_code]?.en}</span>
                </div>
                <ol className="flex flex-wrap items-center gap-1.5" aria-label={`${t("route")} ${tpl.route_code}`}>
                  {steps.map((s, i) => (
                    <li key={i} className="flex items-center gap-1.5">
                      {i > 0 ? <ArrowRight className="size-4 shrink-0 text-slate-400" aria-hidden /> : null}
                      <span className={cn("rounded-md border px-2.5 py-1.5 text-xs leading-tight shadow-sm", KIND_TONE[s.kind])}>
                        <span className="block font-semibold">{s.vi}</span>
                        <span className="block text-[11px] text-muted-foreground">{s.en}</span>
                        {s.hidden ? <span className="mt-0.5 flex items-center gap-1 text-[10px] text-violet-700"><EyeOff className="size-3" />{t("hiddenInPrint")}</span> : null}
                        {s.kind === "notify" ? <span className="mt-0.5 flex items-center gap-1 text-[10px] text-sky-700"><Bell className="size-3" />{t("notifyOnly")}</span> : null}
                        {s.kind === "paper" ? <span className="mt-0.5 flex items-center gap-1 text-[10px] text-orange-700"><FileCheck2 className="size-3" />{t("paperOnly")}</span> : null}
                        {s.cc ? <span className="mt-0.5 flex items-center gap-1 text-[10px] text-sky-700"><Bell className="size-3" />{t("ccTrang")}</span> : null}
                      </span>
                    </li>
                  ))}
                </ol>
                {type === "purchase" && (versions ?? []).find((x) => x.template_id === tpl.id)?.post_review_enabled
                  ? <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><FileCheck2 className="size-3.5" />{t("postReviewNote")}</p> : null}
                {type === "purchase" && (tpl.route_code === "A" || tpl.route_code === "B")
                  ? <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><CalendarDays className="size-3.5" />{t("weeklyCfo")}</p> : null}
              </div>
            );
          })}
        </CardContent>
      </Card>
    );
  };

  return (
    <>
      <PageHeader title={t("title")} description={t("intro")} />
      <div className="flex flex-col gap-4">
        {section("purchase")}
        {section("payment")}
        <Card>
          <CardContent className="grid gap-2 pt-4 text-sm sm:grid-cols-2">
            <p className="flex items-center gap-2"><span className={cn("inline-block h-4 w-6 rounded border", KIND_TONE.review)} />{t("legendReview")}</p>
            <p className="flex items-center gap-2"><span className={cn("inline-block h-4 w-6 rounded border", KIND_TONE.approval)} />{t("legendApproval")}</p>
            <p className="flex items-center gap-2"><span className={cn("inline-block h-4 w-6 rounded border", KIND_TONE.check)} />{t("legendCheck")}</p>
            <p className="flex items-center gap-2"><span className={cn("inline-block h-4 w-6 rounded border", KIND_TONE.notify)} />{t("legendNotify")}</p>
            <p className="flex items-center gap-2"><span className={cn("inline-block h-4 w-6 rounded border", KIND_TONE.paper)} />{t("legendPaper")}</p>
            <p className="sm:col-span-2 text-muted-foreground">{t("finalNotice")}</p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
