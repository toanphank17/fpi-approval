import { Suspense } from "react";
import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/server/session";
import { visibleNav } from "@/lib/nav";
import { Sidebar } from "@/components/shell/sidebar";
import { Header } from "@/components/shell/header";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/env";
import { Card } from "@/components/ui/card";
import { ChangePasswordForm } from "./account/form";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const supabase = await createClient();
  const { count } = await supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null);
  const collapsed = (await cookies()).get("fpi_sidebar")?.value === "1";
  const t = await getTranslations("common");
  const ta = await getTranslations("auth");
  // A self-registered account has no role until an administrator grants one: it sees only this notice.
  const pending = session.roles.length === 0;
  return (
    <div className="flex min-h-dvh">
      <Suspense fallback={<div className="hidden w-60 bg-sidebar md:block" />}>
        <Sidebar sections={visibleNav(session.permissions)} collapsedDefault={collapsed} />
      </Suspense>
      <div className="flex min-w-0 flex-1 flex-col">
        {isDemoMode() ? <div className="bg-amber-100 px-4 py-1 text-center text-xs text-amber-900 no-print">{t("demoBanner")}</div> : null}
        <Header session={session} unread={count ?? 0} />
        <main className="mx-auto w-full max-w-[1400px] flex-1 p-3 sm:p-5">
          {pending ? (
            <div className="mx-auto mt-6 grid max-w-xl gap-4">
              <Card className="p-5">
                <h1 className="text-lg font-semibold">{ta("pendingTitle")}</h1>
                <p className="mt-2 text-sm text-muted-foreground">{ta("pendingBody")}</p>
              </Card>
              <Card className="p-5">
                <h2 className="text-base font-semibold">{ta("changePassword")}</h2>
                <ChangePasswordForm />
              </Card>
            </div>
          ) : children}
        </main>
      </div>
    </div>
  );
}
