"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { checkRequestNoAction } from "@/server/actions/request-no";

/** Live check under the ĐNMH number field: says when the number is already used and offers the next free one. */
export function RequestNoCheck({ value, excludeId, onUse }: { value: string; excludeId?: string; onUse: (next: string) => void }) {
  const t = useTranslations("form");
  const [res, setRes] = useState<{ no: string; taken: boolean; next: string } | null>(null);
  useEffect(() => {
    const v = value.trim().toUpperCase();
    if (!/^DNMH_\d{6}_(THEP|THUNG|MAY|KHAC)_\d{3}$/.test(v)) return;
    let live = true;
    const h = setTimeout(async () => {
      const r = await checkRequestNoAction(v, excludeId);
      if (live) setRes(r ? { no: v, ...r } : null);
    }, 350);
    return () => { live = false; clearTimeout(h); };
  }, [value, excludeId]);
  if (!res || res.no !== value.trim().toUpperCase()) return null;
  if (!res.taken) return <p className="mt-1 text-xs text-emerald-700" data-testid="reqno-free">{t("noFree")}</p>;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-red-700" role="alert" data-testid="reqno-taken">
      <span>{t("noTaken", { no: res.no, next: res.next })}</span>
      <button type="button" className="rounded border border-red-300 bg-white px-2 py-0.5 font-medium text-red-700 hover:bg-red-50" onClick={() => onUse(res.next)}>
        {t("useNext", { next: res.next })}
      </button>
    </div>
  );
}
