"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import * as Icons from "lucide-react";
import type { NavSection } from "@/lib/nav";
import { cn } from "@/lib/utils";

function isActive(href: string, pathname: string, search: URLSearchParams) {
  const [p, q] = href.split("?");
  if (p !== pathname && !(p !== "/" && pathname.startsWith(p + "/") && !q)) return false;
  const want = new URLSearchParams(q ?? "");
  const keys = ["scope", "type", "approved"];
  return keys.every((k) => (want.get(k) ?? null) === (search.get(k) ?? null));
}

export function Sidebar({ sections, collapsedDefault }: { sections: NavSection[]; collapsedDefault: boolean }) {
  const t = useTranslations("nav");
  const tApp = useTranslations("app");
  const tc = useTranslations("common");
  const pathname = usePathname();
  const search = useSearchParams();
  const [collapsed, setCollapsed] = useState(collapsedDefault);
  const [mobileOpen, setMobileOpen] = useState(false);
  useEffect(() => {
    const open = () => setMobileOpen(true);
    window.addEventListener("fpi:open-nav", open);
    return () => window.removeEventListener("fpi:open-nav", open);
  }, []);
  // close the mobile drawer after navigating
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) { setLastPath(pathname); setMobileOpen(false); }

  const nav = (
    <nav className="flex flex-1 flex-col gap-4 overflow-y-auto px-2 py-3" aria-label="Main">
      {sections.map((s) => (
        <div key={s.key}>
          {!collapsed ? <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-sidebar-muted">{t(s.key as never)}</p> : <div className="mx-2 mb-1 h-px bg-sidebar-hover" />}
          <ul className="flex flex-col gap-0.5">
            {s.items.map((i) => {
              const Icon = (Icons as unknown as Record<string, Icons.LucideIcon>)[i.icon] ?? Icons.Circle;
              const active = isActive(i.href, pathname, search);
              return (
                <li key={i.key}>
                  <Link href={i.href} title={collapsed ? t(i.key as never) : undefined} aria-current={active ? "page" : undefined}
                    className={cn("flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-sidebar-foreground/90 hover:bg-sidebar-hover hover:text-white",
                      active && "bg-sidebar-hover font-medium text-white shadow-[inset_2px_0_0_var(--color-accent)]", collapsed && "justify-center")}>
                    <Icon className="size-4 shrink-0" aria-hidden />
                    {!collapsed ? <span className="truncate">{t(i.key as never)}</span> : <span className="sr-only">{t(i.key as never)}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  return (
    <>
      <aside className={cn("sticky top-0 hidden h-dvh shrink-0 flex-col bg-sidebar md:flex", collapsed ? "w-16" : "w-60")}>
        <div className={cn("flex h-14 items-center gap-2 border-b border-sidebar-hover px-3", collapsed && "justify-center")}>
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-accent text-xs font-bold text-sidebar">DP</span>
          {!collapsed ? <span className="truncate text-sm font-semibold text-white">{tApp("shortName")}</span> : null}
        </div>
        {nav}
        <button type="button" onClick={() => { setCollapsed((c) => !c); document.cookie = `fpi_sidebar=${collapsed ? "0" : "1"}; path=/; max-age=31536000; samesite=lax`; }}
          className="m-2 flex items-center justify-center gap-2 rounded-md py-1.5 text-xs text-sidebar-muted hover:bg-sidebar-hover hover:text-white"
          aria-label={collapsed ? tc("expand") : tc("collapse")}>
          {collapsed ? <Icons.ChevronsRight className="size-4" /> : <><Icons.ChevronsLeft className="size-4" />{tc("collapse")}</>}
        </button>
      </aside>
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-72 flex-col bg-sidebar">
            <div className="flex h-14 items-center justify-between border-b border-sidebar-hover px-3">
              <span className="text-sm font-semibold text-white">{tApp("shortName")}</span>
              <button type="button" onClick={() => setMobileOpen(false)} className="rounded p-1 text-sidebar-muted hover:text-white" aria-label={tc("close")}>
                <Icons.X className="size-5" />
              </button>
            </div>
            {nav}
          </aside>
        </div>
      ) : null}
    </>
  );
}

export function MobileNavButton() {
  const tc = useTranslations("common");
  return (
    <button type="button" className="rounded-md p-2 hover:bg-muted md:hidden" aria-label={tc("menu")}
      onClick={() => window.dispatchEvent(new Event("fpi:open-nav"))}>
      <Icons.Menu className="size-5" />
    </button>
  );
}
