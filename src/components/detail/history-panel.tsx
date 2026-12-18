"use client";
import { useLocale, useTranslations } from "next-intl";
import type { RequestBundle } from "@/server/request-bundle";
import { DateText } from "@/components/money";
import { Badge, type Tone } from "@/components/ui/badge";

const TONE: Record<string, Tone> = { submit: "blue", resubmit: "blue", approve: "green", confirm_review: "green", return: "orange", reject: "red", complete_post_review: "teal" };

export function HistoryPanel({ b }: { b: RequestBundle }) {
  const t = useTranslations("decision");
  const td = useTranslations("detail");
  const tf = useTranslations("form");
  const locale = useLocale();
  const stageName = (id: string | null) => { const s = b.stages.find((x) => x.id === id); return s ? (locale === "vi" ? s.name_vi : s.name_en) : ""; };
  const label = (a: string) => a === "submit" ? tf("submit") : a === "resubmit" ? tf("resubmit") : a === "complete_post_review" ? td("postReview") : t(a as "approve");
  return (
    <div className="flex flex-col gap-4">
      <ul className="divide-y divide-border rounded-md border border-border">
        {b.actions.map((a) => {
          const ret = b.returns.find((r) => r.approval_action_id === a.id);
          return (
            <li key={a.id} className="flex flex-col gap-1 p-3 sm:flex-row sm:items-start sm:gap-3">
              <span className="w-36 shrink-0 text-xs text-muted-foreground"><DateText value={a.created_at} time /></span>
              <div className="min-w-0 flex-1">
                <p className="text-sm"><Badge tone={TONE[a.action] ?? "slate"}>{label(a.action)}</Badge> <span className="font-medium">{a.actor?.full_name}</span>
                  <span className="text-muted-foreground"> · {stageName(a.stage_id)} · {td("revisionN", { n: a.revision_no })}</span></p>
                {ret ? <p className="mt-1 text-xs text-orange-700">{td("returnInfo", { stage: stageName(ret.to_stage_id), reason: ret.reason })}</p>
                  : a.comment ? <p className="mt-1 text-xs">“{a.comment}”</p> : null}
              </div>
            </li>
          );
        })}
      </ul>
      {b.instances.length > 1 ? (
        <p className="text-xs text-muted-foreground">{b.instances.map((i) => `${i.version?.template?.code} v${i.version?.version_no}: ${i.status}`).join(" → ")}</p>
      ) : null}
    </div>
  );
}
