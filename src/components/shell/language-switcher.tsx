"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Languages } from "lucide-react";
import { setLocale } from "@/server/actions/auth";
import { cn } from "@/lib/utils";

export function LanguageSwitcher({ current }: { current: "vi" | "en" }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="inline-flex items-center gap-1 rounded-md border border-border bg-card p-0.5" aria-label="Language / Ngôn ngữ" role="group">
      <Languages className="ml-1 size-3.5 text-muted-foreground" aria-hidden />
      {(["vi", "en"] as const).map((l) => (
        <button key={l} type="button" disabled={pending} aria-pressed={current === l}
          onClick={() => start(async () => { await setLocale(l); router.refresh(); })}
          className={cn("rounded px-2 py-0.5 text-xs font-medium uppercase", current === l ? "bg-selected text-primary" : "text-muted-foreground hover:bg-muted")}>
          {l}
        </button>
      ))}
    </div>
  );
}
