"use client";
import { useTranslations } from "next-intl";
import { Badge, type Tone } from "@/components/ui/badge";

export type RequestStatus = "draft" | "submitted" | "in_review" | "pending_approval" | "returned" | "approved" | "rejected" | "in_execution" | "completed" | "archived";

const STATUS_TONE: Record<RequestStatus, Tone> = {
  draft: "slate", submitted: "blue", in_review: "blue", pending_approval: "amber", returned: "orange", approved: "green",
  rejected: "red", in_execution: "violet", completed: "teal", archived: "slate",
};

export function StatusBadge({ status }: { status: string }) {
  const t = useTranslations("status");
  const s = (status in STATUS_TONE ? status : "draft") as RequestStatus;
  return <Badge tone={STATUS_TONE[s]}><span className="size-1.5 rounded-full bg-current opacity-70" aria-hidden />{t(s)}</Badge>;
}

const TASK_TONE: Record<string, Tone> = { pending: "amber", approved: "green", returned: "orange", rejected: "red", invalidated: "slate", superseded: "slate", notStarted: "slate" };
export function TaskStatusBadge({ status }: { status: string }) {
  const t = useTranslations("taskStatus");
  return <Badge tone={TASK_TONE[status] ?? "slate"}>{t(status as "pending")}</Badge>;
}

export function RouteBadge({ route, long = false }: { route: string | null; long?: boolean }) {
  const t = useTranslations("route");
  if (!route) return <Badge tone="slate">{t("none")}</Badge>;
  const tone: Tone = route === "S" ? "violet" : route === "B" ? "blue" : "emerald";
  return <Badge tone={tone} title={t(route as "S")}>{long ? t(route as "S") : `${t("label")} ${route}`}</Badge>;
}

export function TypeBadge({ type }: { type: string }) {
  const t = useTranslations("requestType");
  return <Badge tone={type === "purchase" ? "emerald" : "blue"}>{t(type === "purchase" ? "purchaseShort" : "paymentShort")}</Badge>;
}
