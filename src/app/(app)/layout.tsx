import { Suspense } from "react";
import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/server/session";
import { visibleNav } from "@/lib/nav";
import { Sidebar } from "@/components/shell/sidebar";
import { Header } from "@/components/shell/header";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/env";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const supabase = await createClient();
  const { count } = await supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null);
  const collapsed = (await cookies()).get("fpi_sidebar")?.value === "1";
  const t = await getTranslations("common");
  return (
    <div className="flex min-h-dvh">
      <Suspense fallback={<div className="hidden w-60 bg-sidebar md:block" />}>
        <Sidebar sections={visibleNav(session.permissions)} collapsedDefault={collapsed} />
      </Suspense>
      <div className="flex min-w-0 flex-1 flex-col">
        {isDemoMode() ? <div className="bg-amber-100 px-4 py-1 text-center text-xs text-amber-900 no-print">{t("demoBanner")}</div> : null}
        <Header session={session} unread={count ?? 0} />
        <main className="mx-auto w-full max-w-[1400px] flex-1 p-3 sm:p-5">{children}</main>
      </div>
    </div>
  );
}
