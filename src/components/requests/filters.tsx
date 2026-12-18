"use client";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";

interface Opt { id: string; name_vi: string; name_en: string; company_id?: string }

export function RequestFilters({ companies, departments, savedFilters }: {
  companies: Opt[]; departments: Opt[]; savedFilters: { id: string; name: string; filters: Record<string, string> }[];
}) {
  const t = useTranslations("requests");
  const tc = useTranslations("common");
  const ts = useTranslations("status");
  const tcl = useTranslations("classification");
  const tr = useTranslations("requestType");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const [pending, start] = useTransition();
  const nm = (o: Opt) => (locale === "vi" ? o.name_vi : o.name_en);
  const set = (k: string, v: string) => {
    const p = new URLSearchParams(sp.toString());
    if (v) p.set(k, v); else p.delete(k);
    p.delete("page");
    start(() => router.push(`${pathname}?${p.toString()}`));
  };
  const statuses = ["draft", "in_review", "pending_approval", "returned", "approved", "rejected", "in_execution", "completed"] as const;
  return (
    <div className="flex flex-col gap-2 border-b border-border p-3" aria-busy={pending}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-7">
        <form className="col-span-2 sm:col-span-3 lg:col-span-2" onSubmit={(e) => { e.preventDefault(); set("q", String(new FormData(e.currentTarget).get("q") ?? "")); }}>
          <Input name="q" defaultValue={sp.get("q") ?? ""} placeholder={t("searchPlaceholder")} aria-label={tc("search")} />
        </form>
        <NativeSelect aria-label={tc("type")} value={sp.get("type") ?? ""} onChange={(e) => set("type", e.target.value)}>
          <option value="">{tc("type")}: {tc("all")}</option>
          <option value="purchase">{tr("purchase")}</option>
          <option value="payment">{tr("payment")}</option>
        </NativeSelect>
        <NativeSelect aria-label={tc("status")} value={sp.get("status") ?? ""} onChange={(e) => set("status", e.target.value)}>
          <option value="">{tc("status")}: {tc("all")}</option>
          {statuses.map((s) => <option key={s} value={s}>{ts(s)}</option>)}
        </NativeSelect>
        <NativeSelect aria-label={tc("company")} value={sp.get("company") ?? ""} onChange={(e) => set("company", e.target.value)}>
          <option value="">{tc("company")}: {tc("all")}</option>
          {companies.map((c) => <option key={c.id} value={c.id}>{nm(c)}</option>)}
        </NativeSelect>
        <NativeSelect aria-label={tc("department")} value={sp.get("department") ?? ""} onChange={(e) => set("department", e.target.value)}>
          <option value="">{tc("department")}: {tc("all")}</option>
          {departments.filter((d) => !sp.get("company") || d.company_id === sp.get("company")).map((d) => <option key={d.id} value={d.id}>{nm(d)}</option>)}
        </NativeSelect>
        <NativeSelect aria-label="classification" value={sp.get("classification") ?? ""} onChange={(e) => set("classification", e.target.value)}>
          <option value="">{tc("all")}</option>
          {(["steel", "carton", "subcontract_sewing", "other"] as const).map((c) => <option key={c} value={c}>{tcl(c)}</option>)}
        </NativeSelect>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-xs text-muted-foreground">{tc("from")}
          <Input type="date" className="h-8 w-36" value={sp.get("from") ?? ""} onChange={(e) => set("from", e.target.value)} /></label>
        <label className="flex items-center gap-1 text-xs text-muted-foreground">{tc("to")}
          <Input type="date" className="h-8 w-36" value={sp.get("to") ?? ""} onChange={(e) => set("to", e.target.value)} /></label>
        <NativeSelect className="h-8 w-44" aria-label={t("sort")} value={sp.get("sort") ?? "newest"} onChange={(e) => set("sort", e.target.value)}>
          <option value="newest">{t("sortNewest")}</option>
          <option value="oldest">{t("sortOldest")}</option>
          <option value="amount_desc">{t("sortAmountDesc")}</option>
          <option value="amount_asc">{t("sortAmountAsc")}</option>
        </NativeSelect>
        {savedFilters.length ? (
          <NativeSelect className="h-8 w-44" aria-label={tc("savedFilters")} value="" onChange={(e) => {
            const f = savedFilters.find((x) => x.id === e.target.value);
            if (f) start(() => router.push(`${pathname}?${new URLSearchParams(f.filters).toString()}`));
          }}>
            <option value="">{tc("savedFilters")}…</option>
            {savedFilters.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </NativeSelect>
        ) : null}
        <SaveFilterButton />
        <Button variant="ghost" size="sm" onClick={() => start(() => router.push(pathname + (sp.get("scope") ? `?scope=${sp.get("scope")}` : "")))}>{tc("reset")}</Button>
      </div>
    </div>
  );
}

function SaveFilterButton() {
  const tc = useTranslations("common");
  const sp = useSearchParams();
  const router = useRouter();
  return (
    <Button variant="outline" size="sm" onClick={async () => {
      const name = window.prompt(tc("filterName"));
      if (!name) return;
      const { saveFilter } = await import("@/server/actions/filters");
      const filters = Object.fromEntries(Array.from(sp.entries()).filter(([k]) => k !== "page"));
      await saveFilter(name, filters);
      router.refresh();
    }}>{tc("saveFilter")}</Button>
  );
}
