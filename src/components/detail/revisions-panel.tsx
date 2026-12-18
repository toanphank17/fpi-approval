"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { DateText } from "@/components/money";
import { Button } from "@/components/ui/button";

type Rev = { id: string; revision_no: number; snapshot: Record<string, unknown>; content_hash: string; changed_fields: string[]; sensitive_changed: boolean; reason: string; created_at: string; author: { full_name: string } | null };

function fmt(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "object") return JSON.stringify(v, null, 1).slice(0, 1500);
  return String(v);
}

export function RevisionsPanel({ revisions }: { revisions: Rev[] }) {
  const t = useTranslations("detail");
  const [open, setOpen] = useState<number | null>(null);
  if (!revisions.length) return <p className="text-sm text-muted-foreground">{t("noRevisions")}</p>;
  return (
    <ul className="flex flex-col gap-3">
      {revisions.map((r, i) => {
        const prev = revisions[i + 1];
        return (
          <li key={r.id} className="rounded-md border border-border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold">{t("revisionN", { n: r.revision_no })}</span>
              <Badge tone="slate">{r.reason}</Badge>
              {r.sensitive_changed ? <Badge tone="orange">{t("sensitiveChanged")}</Badge> : null}
              <span className="text-xs text-muted-foreground">{r.author?.full_name} · <DateText value={r.created_at} time /></span>
              <span className="font-mono text-xs text-muted-foreground" title={r.content_hash}>#{r.content_hash.slice(0, 10)}</span>
            </div>
            {prev ? (
              <>
                <p className="mt-1 text-xs text-muted-foreground">{t("changedFields")}: {r.changed_fields.join(", ") || "—"}</p>
                <Button size="sm" variant="link" onClick={() => setOpen(open === r.revision_no ? null : r.revision_no)}>{t("compareWith")}</Button>
                {open === r.revision_no ? (
                  <div className="mt-2 overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead><tr className="text-left text-muted-foreground"><th className="p-1">{t("field")}</th><th className="p-1">{t("oldValue")} (v{prev.revision_no})</th><th className="p-1">{t("newValue")} (v{r.revision_no})</th></tr></thead>
                      <tbody>
                        {r.changed_fields.filter((f) => f !== "documents" || true).map((f) => (
                          <tr key={f} className="border-t border-border align-top">
                            <td className="p-1 font-medium">{f}</td>
                            <td className="p-1"><pre className="whitespace-pre-wrap break-all bg-red-50 p-1">{fmt(prev.snapshot[f])}</pre></td>
                            <td className="p-1"><pre className="whitespace-pre-wrap break-all bg-green-50 p-1">{fmt(r.snapshot[f])}</pre></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
