"use client";
import { useLocale } from "next-intl";
import { formatVnd } from "@/lib/domain/money";
import { formatDate, formatDateTime } from "@/lib/domain/format";
import { cn } from "@/lib/utils";

export function Money({ value, className, unit = true }: { value: string | number | null | undefined; className?: string; unit?: boolean }) {
  const locale = useLocale() as "vi" | "en";
  return <span className={cn("tabular whitespace-nowrap", className)}>{value === null || value === undefined ? "—" : formatVnd(value, locale, unit)}</span>;
}
export function DateText({ value, time = false }: { value: string | null | undefined; time?: boolean }) {
  const locale = useLocale() as "vi" | "en";
  return <span className="tabular whitespace-nowrap">{time ? formatDateTime(value, locale) : formatDate(value, locale)}</span>;
}
