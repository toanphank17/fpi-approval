import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "./button";
import { cn } from "@/lib/utils";

export async function Pagination({ page, pageCount, params, basePath }: { page: number; pageCount: number; params: Record<string, string | undefined>; basePath: string }) {
  const t = await getTranslations("common");
  if (pageCount <= 1) return null;
  const href = (p: number) => {
    const sp = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]);
    sp.set("page", String(p));
    return `${basePath}?${sp.toString()}`;
  };
  return (
    <nav className="flex items-center justify-between gap-2 border-t border-border px-3 py-2 text-sm" aria-label="Pagination">
      <span className="text-muted-foreground">{t("page", { page, total: pageCount })}</span>
      <div className="flex gap-1">
        <Link aria-disabled={page <= 1} className={cn(buttonVariants({ variant: "outline", size: "sm" }), page <= 1 && "pointer-events-none opacity-50")} href={href(page - 1)}>{t("previous")}</Link>
        <Link aria-disabled={page >= pageCount} className={cn(buttonVariants({ variant: "outline", size: "sm" }), page >= pageCount && "pointer-events-none opacity-50")} href={href(page + 1)}>{t("next")}</Link>
      </div>
    </nav>
  );
}
