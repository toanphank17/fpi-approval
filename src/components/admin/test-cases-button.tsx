"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FlaskConical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/misc";
import { createTestCasesAction, type TestCaseResult } from "@/server/actions/test-cases";

/** Super Admin: create and submit one [TEST] request per approval route; the role holders get the real emails. */
export function TestCasesButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [res, setRes] = useState<{ results: TestCaseResult[]; error?: string } | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={pending} onClick={() => {
          if (!window.confirm("Tạo và gửi các đề nghị [TEST] còn thiếu? Lần đầu: 3 ĐNMH (S/A/B). Khi ĐNMH đã duyệt xong, bấm lại để tạo 3 ĐNTT liên kết. Người duyệt sẽ nhận email thật.")) return;
          start(async () => { const r = await createTestCasesAction(); setRes(r); router.refresh(); });
        }}><FlaskConical />{pending ? "Đang tạo…" : "Tạo bộ test case"}</Button>
        <span className="text-xs text-muted-foreground">Lần 1 tạo 3 ĐNMH (S/A/B). Khi các ĐNMH đã duyệt, bấm lại để tạo 3 ĐNTT gắn với chúng. Tên bắt đầu bằng [TEST], người đề nghị là bạn; xóa được ở bảng dưới.</span>
      </div>
      {res?.error ? <Alert tone="error">{res.error}</Alert> : null}
      {res?.results.length ? (
        <ul className="rounded-md border border-border p-3 text-sm">
          {res.results.map((r) => (
            <li key={r.label} className="flex flex-wrap gap-2 py-0.5">
              <span className={r.error ? "text-red-700" : r.id ? "text-green-700" : "text-amber-600"}>{r.error ? "✗" : r.id ? "✓" : "…"}</span>
              <span className="font-medium">{r.label}</span>
              {r.id ? <Link className="text-primary hover:underline" href={`/requests/${r.id}`}>{r.requestNo}</Link> : null}
              {r.error ? <span className="text-red-700">{r.error}</span> : <span className="text-muted-foreground">{r.note}</span>}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
