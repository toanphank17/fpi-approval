"use client";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Search } from "lucide-react";

export function GlobalSearch() {
  const t = useTranslations("requests");
  const router = useRouter();
  return (
    <form role="search" className="relative hidden w-full max-w-md sm:block"
      onSubmit={(e) => {
        e.preventDefault();
        const q = String(new FormData(e.currentTarget).get("q") ?? "").trim();
        router.push(q ? `/requests?q=${encodeURIComponent(q)}` : "/requests");
      }}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input name="q" type="search" placeholder={t("searchPlaceholder")} aria-label={t("searchPlaceholder")}
        className="h-9 w-full rounded-md border border-border bg-background pl-8 pr-3 text-sm focus-visible:outline-2 focus-visible:outline-ring" />
    </form>
  );
}
