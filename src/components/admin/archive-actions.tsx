"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { HardDrive, Play, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { disconnectDriveAction, runArchiveNowAction } from "@/server/actions/archive";

export function ArchiveActions({ configured, connected }: { configured: boolean; connected: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap gap-2">
      {configured ? <Button asChild variant={connected ? "outline" : "default"} size="sm"><a href="/api/google/oauth/start"><HardDrive />{connected ? "Kết nối lại" : "Kết nối Google Drive"}</a></Button> : null}
      {connected ? <>
        <Button size="sm" disabled={pending} onClick={() => start(async () => {
          const r = await runArchiveNowAction();
          if (r.errors.length) toast.error(`${r.requests} đề nghị, ${r.files} file. Lỗi: ${r.errors.slice(0, 2).join(" | ")}`);
          else toast.success(`Đã chuyển ${r.files} file của ${r.requests} đề nghị lên Drive.`);
          router.refresh();
        })}><Play />{pending ? "Đang chuyển…" : "Chuyển ngay"}</Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => {
          if (!window.confirm("Ngắt kết nối Google Drive? File đã chuyển vẫn nằm trên Drive nhưng hệ thống sẽ không mở được cho tới khi kết nối lại.")) return;
          start(async () => { await disconnectDriveAction(); router.refresh(); });
        }}><Unplug />Ngắt kết nối</Button>
      </> : null}
    </div>
  );
}
