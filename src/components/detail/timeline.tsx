"use client";
import { useLocale, useTranslations } from "next-intl";
import { Check, Clock, CornerUpLeft, X, Circle, Ban } from "lucide-react";
import type { RequestBundle } from "@/server/request-bundle";
import { TaskStatusBadge } from "@/components/requests/badges";
import { DateText } from "@/components/money";
import { cn } from "@/lib/utils";

export function ApprovalTimeline({ b }: { b: RequestBundle }) {
  const t = useTranslations("detail");
  const ta = useTranslations("admin");
  const locale = useLocale();
  const inst = b.activeInstance;
  const nm = (x: { name_vi: string; name_en: string } | null | undefined) => (x ? (locale === "vi" ? x.name_vi : x.name_en) : "—");
  if (!inst) {
    return <p className="text-sm text-muted-foreground">{t("noRevisions")}</p>;
  }
  const stages = b.stages.filter((s) => s.version_id === inst.workflow_version_id && s.is_enabled).sort((a, z) => a.seq - z.seq);
  const tasks = b.tasks.filter((x) => x.instance_id === inst.id);
  const submitAction = [...b.actions].reverse().find((a) => a.action === "submit" || a.action === "resubmit");
  return (
    <ol className="relative flex flex-col gap-0" aria-label={t("timeline")}>
      {stages.map((s, idx) => {
        const last = [...tasks].reverse().find((x) => x.stage_id === s.id);
        let status = "notStarted";
        let who: string | null = null;
        let at: string | null = null;
        let comment: string | null = null;
        if (s.stage_kind === "submission") {
          status = b.req.status === "returned" && inst.current_stage_id === s.id ? "returned" : submitAction ? "approved" : "pending";
          who = (b.req.requester as { full_name: string } | null)?.full_name ?? null;
          at = submitAction?.created_at ?? null;
        } else if (last) {
          status = last.status === "approved" && !last.is_valid ? "invalidated" : last.status;
          who = last.completed_by_profile?.full_name ?? null;
          at = last.completed_at ?? last.created_at;
          comment = last.decision_comment;
        }
        const Icon = status === "approved" ? Check : status === "pending" ? Clock : status === "returned" ? CornerUpLeft : status === "rejected" ? X : status === "invalidated" ? Ban : Circle;
        const color = status === "approved" ? "bg-green-600 text-white" : status === "pending" ? "bg-amber-500 text-white" : status === "returned" ? "bg-orange-500 text-white" : status === "rejected" ? "bg-red-600 text-white" : "bg-slate-200 text-slate-500";
        const overdue = status === "pending" && last?.due_at && new Date(last.due_at) < new Date();
        return (
          <li key={s.id} className="relative flex gap-3 pb-5 last:pb-0">
            {idx < stages.length - 1 ? <span className="absolute left-[13px] top-7 h-[calc(100%-1.5rem)] w-px bg-border" aria-hidden /> : null}
            <span className={cn("relative z-10 grid size-7 shrink-0 place-items-center rounded-full", color)}><Icon className="size-3.5" aria-hidden /></span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="text-sm font-medium">{nm(s)}</p>
                <TaskStatusBadge status={status} />
                {overdue ? <span className="text-xs font-medium text-red-600">⏰</span> : null}
              </div>
              <p className="text-xs text-muted-foreground">
                {s.stage_kind === "submission" ? t("stageAssignee") + ": " + (who ?? "—") : `${nm(s.role)} · ${ta(`company_${s.assignment_company}` as "company_request")}`}
              </p>
              {who && s.stage_kind !== "submission" ? <p className="text-xs">{who}</p> : null}
              {at && status !== "notStarted" ? <p className="text-xs text-muted-foreground"><DateText value={at} time /></p> : null}
              {comment ? <p className="mt-1 rounded bg-muted px-2 py-1 text-xs">“{comment}”</p> : null}
              {status === "invalidated" ? <p className="mt-1 text-xs text-muted-foreground">{t("invalidatedNote")}</p> : null}
            </div>
          </li>
        );
      })}
      {inst.version?.post_review_enabled ? (() => {
        const pr = b.postReviews[0];
        const st = pr?.status;
        const color = st === "ok" ? "bg-green-600 text-white" : st === "exception" ? "bg-red-600 text-white" : st === "pending" ? "bg-amber-500 text-white" : "bg-slate-200 text-slate-500";
        const Icon = st === "ok" ? Check : st === "exception" ? X : st === "pending" ? Clock : Circle;
        return (
          <li className="relative flex gap-3 pt-2">
            <span className={cn("relative z-10 grid size-7 shrink-0 place-items-center rounded-full", color)}><Icon className="size-3.5" aria-hidden /></span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className="text-sm font-medium">{t("postReview")}</p>
                {st === "ok" ? <span className="rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700 ring-1 ring-green-200">{t("checked")}</span>
                  : st === "exception" ? <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 ring-1 ring-red-200">{t("checkException")}</span>
                  : st === "pending" ? <TaskStatusBadge status="pending" /> : null}
              </div>
              {pr && st !== "pending" ? <>
                {pr.reviewer?.full_name ? <p className="text-xs">{pr.reviewer.full_name}</p> : null}
                {pr.reviewed_at ? <p className="text-xs text-muted-foreground"><DateText value={pr.reviewed_at} time /></p> : null}
                {pr.result_note ? <p className="mt-1 rounded bg-muted px-2 py-1 text-xs">“{pr.result_note}”</p> : null}
              </> : <p className="text-xs text-muted-foreground">{t("postReviewNote")}</p>}
            </div>
          </li>
        );
      })() : null}
    </ol>
  );
}
