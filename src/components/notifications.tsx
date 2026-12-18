"use client";
import { useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DateText } from "@/components/money";
import { markNotificationsReadAction } from "@/server/actions/requests";
import { cn } from "@/lib/utils";

type Row = { id: string; request_id: string | null; event_type: string; params: Record<string, string>; read_at: string | null; created_at: string };

export function NotificationList({ rows }: { rows: Row[] }) {
  const t = useTranslations("notifications");
  const locale = useLocale();
  const router = useRouter();
  const [, start] = useTransition();
  const text = (r: Row) => {
    const key = `event_${r.event_type}` as "event_request_submitted";
    const args = { no: r.params.request_no ?? "", stage: (locale === "vi" ? r.params.stage_vi : r.params.stage_en) ?? "",
      name: r.params.full_name ?? "", email: r.params.email ?? "" };
    return t.has(key) ? t(key, args) : `${r.event_type} ${args.no}`;
  };
  return (
    <ul className="divide-y divide-border">
      {rows.map((r) => (
        <li key={r.id}>
          <button type="button" className={cn("flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-subtle", !r.read_at && "bg-selected/40")}
            onClick={() => start(async () => {
              if (!r.read_at) await markNotificationsReadAction([r.id]);
              const path = r.params.path;
              if (r.request_id) router.push(`/requests/${r.request_id}`);
              else if (path && path.startsWith("/admin/")) router.push(path);
              else router.refresh();
            })}>
            <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", r.read_at ? "bg-transparent" : "bg-accent")} aria-label={r.read_at ? undefined : t("unread")} />
            <span className="min-w-0 flex-1">
              <span className={cn("block text-sm", !r.read_at && "font-medium")}>{text(r)}</span>
              {r.params.title ? <span className="block truncate text-xs text-muted-foreground">{r.params.title}</span> : null}
            </span>
            <span className="text-xs text-muted-foreground"><DateText value={r.created_at} time /></span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function MarkAllRead({ disabled }: { disabled: boolean }) {
  const t = useTranslations("notifications");
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button size="sm" variant="outline" disabled={disabled || pending} onClick={() => start(async () => { await markNotificationsReadAction(null); router.refresh(); })}>
      <CheckCheck />{t("markAllRead")}
    </Button>
  );
}
