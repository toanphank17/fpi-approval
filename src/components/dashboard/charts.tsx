"use client";
import { useLocale, useTranslations } from "next-intl";
import { Bar, BarChart, CartesianGrid, LabelList, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatVnd } from "@/lib/domain/money";

// Validated palette (light surface): purchase = brand emerald, payment = orange; payment < 3:1 contrast,
// so both charts ship with a legend, value tooltips and a table view.
const SERIES = { purchase: "#047857", payment: "#f47230" };
const INK = "#0F172A";
const MUTED = "#64748B";
const GRID = "#E2E8F0";

const compact = (v: number, locale: string) =>
  new Intl.NumberFormat(locale === "vi" ? "vi-VN" : "en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v);

export function StatusChart({ data }: { data: { status: string; label: string; count: number }[] }) {
  const t = useTranslations("dashboard");
  const tc = useTranslations("common");
  if (!data.length) return <p className="py-8 text-center text-sm text-muted-foreground">{tc("noResults")}</p>;
  return (
    <figure>
      <div style={{ height: Math.max(160, data.length * 34) }} role="img" aria-label={t("statusDistribution")}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ left: 8, right: 40, top: 4, bottom: 4 }} barCategoryGap={6}>
            <XAxis type="number" hide allowDecimals={false} />
            <YAxis type="category" dataKey="label" width={130} tick={{ fill: MUTED, fontSize: 12 }} axisLine={false} tickLine={false} />
            <Tooltip cursor={{ fill: "#ECFDF5" }} formatter={(v) => [String(v), tc("results", { count: Number(v) })]} contentStyle={{ borderRadius: 8, borderColor: GRID, fontSize: 12 }} />
            <Bar dataKey="count" fill={SERIES.purchase} radius={[0, 4, 4, 0]} maxBarSize={22} isAnimationActive={false}>
              <LabelList dataKey="count" position="right" fill={INK} fontSize={12} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

export function TrendChart({ data }: { data: { month: string; purchase: number; payment: number }[] }) {
  const t = useTranslations("dashboard");
  const locale = useLocale();
  return (
    <figure>
      <div className="h-64" role="img" aria-label={t("monthlyTrend")}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ left: 0, right: 8, top: 8, bottom: 0 }} barGap={2}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="month" tick={{ fill: MUTED, fontSize: 12 }} axisLine={{ stroke: GRID }} tickLine={false} />
            <YAxis tickFormatter={(v) => compact(Number(v), locale)} tick={{ fill: MUTED, fontSize: 12 }} axisLine={false} tickLine={false} width={56} />
            <Tooltip cursor={{ fill: "#F1F5F9" }} formatter={(v, name) => [formatVnd(Number(v), locale as "vi"), name === "purchase" ? t("purchase") : t("payment")]}
              contentStyle={{ borderRadius: 8, borderColor: GRID, fontSize: 12 }} />
            <Legend formatter={(v) => <span style={{ color: INK, fontSize: 12 }}>{v === "purchase" ? t("purchase") : t("payment")}</span>} iconType="circle" iconSize={8} itemSorter={(i) => (i.dataKey === "purchase" ? 0 : 1)} />
            <Bar dataKey="purchase" fill={SERIES.purchase} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} stroke="#fff" strokeWidth={1} />
            <Bar dataKey="payment" fill={SERIES.payment} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} stroke="#fff" strokeWidth={1} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-muted-foreground">{t("tableView")}</summary>
        <table className="mt-2 w-full">
          <thead><tr className="text-muted-foreground"><th className="text-left font-medium">{t("month")}</th><th className="text-right font-medium">{t("purchase")}</th><th className="text-right font-medium">{t("payment")}</th></tr></thead>
          <tbody>{data.map((d) => <tr key={d.month}><td>{d.month}</td><td className="text-right tabular">{formatVnd(d.purchase, locale as "vi")}</td><td className="text-right tabular">{formatVnd(d.payment, locale as "vi")}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}
