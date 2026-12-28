import { requirePerm } from "@/server/session";
import { createClient } from "@/lib/supabase/server";
import { googleConfigured, redirectUri } from "@/server/archive/drive";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, PageHeader } from "@/components/ui/misc";
import { DateText } from "@/components/money";
import { ArchiveActions } from "@/components/admin/archive-actions";

type Overview = {
  connected: { email: string; connected_at: string; last_run_at: string | null; last_run_note: string | null; round_started_at: string | null; round_open: boolean } | null;
  archived_requests: number; archived_files: number; due_now: number; after_days: number; every_days: number; account: string;
};

const ERRORS: Record<string, string> = {
  not_configured: "Chưa khai báo GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET trên Vercel.",
  wrong_account: "Bạn đã đăng nhập Google bằng tài khoản khác. Hãy chọn đúng tài khoản lưu trữ.",
  no_refresh_token: "Google không trả về quyền truy cập lâu dài. Hãy bấm Kết nối lại.",
  state: "Phiên kết nối đã hết hạn. Hãy bấm Kết nối lại.",
  access_denied: "Bạn đã từ chối cấp quyền trên Google.",
};

/** Super Admin: Google Drive archive of attached files (Tom, 2026-12-21). */
export default async function ArchivePage({ searchParams }: { searchParams: Promise<{ connected?: string; error?: string; got?: string }> }) {
  await requirePerm("admin.settings");
  const sp = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.rpc("archive_overview");
  const o = data as Overview | null;
  const configured = googleConfigured();
  return (
    <>
      <PageHeader title="Lưu trữ Google Drive" description={`File đính kèm của đề nghị đã hoàn tất hoặc bị từ chối quá ${o?.after_days ?? 7} ngày được chuyển sang Google Drive của ${o?.account ?? "tài khoản lưu trữ"}. Thông tin đề nghị, lịch sử duyệt và nhật ký vẫn ở lại hệ thống.`} />
      {sp.connected ? <Alert tone="success" className="mb-3">Đã kết nối Google Drive.</Alert> : null}
      {sp.error ? <Alert tone="error" className="mb-3">{ERRORS[sp.error] ?? `Không kết nối được (${sp.error}).`}{sp.got ? ` (${sp.got})` : ""}</Alert> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Kết nối</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {!configured ? (
              <Alert tone="warning">
                Chưa khai báo ứng dụng Google. Cần thêm GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET trên Vercel, với Redirect URI:
                <code className="mt-1 block break-all rounded bg-muted px-2 py-1 text-xs">{redirectUri()}</code>
              </Alert>
            ) : o?.connected ? (
              <>
                <p>Đang lưu vào Drive của <b>{o.connected.email}</b> (kết nối lúc <DateText value={o.connected.connected_at} time />).</p>
                <p className="text-muted-foreground">Thư mục trên Drive: <b>DP Approval - Lưu trữ / Tháng / Tuần / Số ĐNMH</b> (ĐNTT gắn ĐNMH nằm chung thư mục ĐNMH; ĐNTT không gắn có thư mục riêng). Mỗi thư mục có file PDF phiếu đề nghị và file đính kèm.</p>
                <p>Lần chạy gần nhất: {o.connected.last_run_at ? <><DateText value={o.connected.last_run_at} time /> · {o.connected.last_run_note}</> : "chưa chạy"}</p>
                <p>Đợt tự động tiếp theo: {o.connected.round_open ? "đang chạy tiếp (đợt chưa xong)" : o.connected.round_started_at
                  ? <DateText value={new Date(new Date(o.connected.round_started_at).getTime() + (o.every_days ?? 14) * 86_400_000).toISOString()} />
                  : "lần chạy hằng ngày kế tiếp"}</p>
              </>
            ) : <p>Chưa kết nối. Bấm <b>Kết nối Google Drive</b> và đăng nhập bằng <b>{o?.account}</b>.</p>}
            <ArchiveActions configured={configured} connected={!!o?.connected} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Tình trạng</CardTitle></CardHeader>
          <CardContent>
            <dl className="grid grid-cols-3 gap-3 text-center">
              <div><dt className="text-xs text-muted-foreground">Chờ chuyển</dt><dd className="text-2xl font-semibold">{o?.due_now ?? 0}</dd><p className="text-xs text-muted-foreground">đề nghị</p></div>
              <div><dt className="text-xs text-muted-foreground">Đã lưu trữ</dt><dd className="text-2xl font-semibold">{o?.archived_requests ?? 0}</dd><p className="text-xs text-muted-foreground">đề nghị</p></div>
              <div><dt className="text-xs text-muted-foreground">File trên Drive</dt><dd className="text-2xl font-semibold">{o?.archived_files ?? 0}</dd><p className="text-xs text-muted-foreground">file</p></div>
            </dl>
            <p className="mt-4 text-xs text-muted-foreground">{`Hệ thống tự chạy ${o?.every_days ?? 14} ngày một lần; nút "Chạy ngay" chạy bất kỳ lúc nào. Thư mục trên Drive do hệ thống tự tạo.`} File đã chuyển vẫn mở được ngay trong đề nghị (hệ thống lấy từ Drive), người xem không cần quyền trên Drive.</p>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
