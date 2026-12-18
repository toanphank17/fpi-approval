import { getTranslations } from "next-intl/server";
import { requireSession } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader } from "@/components/ui/misc";
import { Pagination } from "@/components/ui/pagination";
import { NotificationList, MarkAllRead } from "@/components/notifications";

const PAGE = 30;

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ page?: string; unread?: string }> }) {
  const sp = await searchParams;
  const session = await requireSession();
  const t = await getTranslations("notifications");
  const page = Math.max(1, Number(sp.page) || 1);
  const supabase = await createClient();
  let q = supabase.from("notifications").select("id, request_id, event_type, params, read_at, created_at", { count: "exact" })
    .eq("user_id", session.userId).order("created_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  if (sp.unread === "1") q = q.is("read_at", null);
  const { data, count } = await q;
  const rows = (data ?? []) as { id: string; request_id: string | null; event_type: string; params: Record<string, string>; read_at: string | null; created_at: string }[];
  return (
    <>
      <PageHeader title={t("title")} actions={<MarkAllRead disabled={!rows.some((r) => !r.read_at)} />} />
      <Card>
        {rows.length ? <NotificationList rows={rows} /> : <EmptyState title={t("empty")} />}
        <Pagination page={page} pageCount={Math.max(1, Math.ceil((count ?? 0) / PAGE))} params={sp as Record<string, string>} basePath="/notifications" />
      </Card>
    </>
  );
}
