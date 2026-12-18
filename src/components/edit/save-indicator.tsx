"use client";
import { useLocale, useTranslations } from "next-intl";
import { Check, CloudUpload, Loader2, TriangleAlert } from "lucide-react";
import type { ActionResult } from "@/lib/errors";
import { useErrorText } from "@/components/use-error-text";

export function SaveIndicator({ state, savedAt, error }: { state: string; savedAt: Date | null; error: ActionResult<number> | null }) {
  const t = useTranslations("form");
  const tc = useTranslations("common");
  const locale = useLocale();
  const errorText = useErrorText();
  if (state === "saving") return <span className="flex items-center gap-1 text-xs text-muted-foreground" aria-live="polite"><Loader2 className="size-3.5 animate-spin" />{tc("saving")}</span>;
  if (state === "dirty") return <span className="flex items-center gap-1 text-xs text-amber-700" aria-live="polite"><CloudUpload className="size-3.5" />{t("unsaved")}</span>;
  if (state === "error" && error && !error.ok) return (
    <span className="flex items-center gap-1 text-xs text-destructive" role="alert"><TriangleAlert className="size-3.5" />{errorText(error.error)}
      {error.error.code === "STALE_PAGE" ? <button type="button" className="ml-1 underline" onClick={() => window.location.reload()}>{tc("reload")}</button> : null}
    </span>
  );
  if (state === "saved" && savedAt) return <span className="flex items-center gap-1 text-xs text-green-700" aria-live="polite"><Check className="size-3.5" />{t("autosaved", { time: savedAt.toLocaleTimeString(locale === "vi" ? "vi-VN" : "en-GB") })}</span>;
  return <span className="text-xs text-muted-foreground">{t("autosave")}</span>;
}
