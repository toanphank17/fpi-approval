"use client";
import { useTranslations } from "next-intl";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Money } from "@/components/money";
import type { Quotation } from "@/server/request-bundle";
import { cn } from "@/lib/utils";

type Item = { id: string; line_no: number; item_code: string | null; item_name: string; specification: string | null; unit: string; quantity: string };

export function ComparisonTable({ items, quotations, selectedId }: { items: Item[]; quotations: Quotation[]; selectedId: string | null }) {
  const t = useTranslations("quotation");
  const tf = useTranslations("form");
  if (!quotations.length) return <p className="p-4 text-sm text-muted-foreground">{t("empty")}</p>;
  const totals = quotations.filter((q) => q.is_comparable && BigInt(q.total_payable) > BigInt(0)).map((q) => BigInt(q.total_payable));
  const min = totals.length ? totals.reduce((a, b) => (b < a ? b : a)) : null;
  const cell = (q: Quotation) => cn("text-right", q.id === selectedId && "bg-subtle");
  return (
    <Table className="text-xs sm:text-sm">
      <THead>
        <TR>
          <TH className="min-w-48">{tf("itemName")}</TH>
          <TH className="text-right">{tf("quantity")}</TH>
          {quotations.map((q) => (
            <TH key={q.id} colSpan={2} className={cn("text-center", q.id === selectedId && "bg-selected text-primary")}>
              <span className="block max-w-56 truncate">{q.supplier?.name}</span>
              <span className="flex justify-center gap-1">
                {q.id === selectedId ? <Badge tone="emerald">{t("selected")}</Badge> : null}
                {!q.is_comparable ? <Badge tone="slate">{t("notComparable")}</Badge> : null}
                {min !== null && q.is_comparable && BigInt(q.total_payable) === min ? <Badge tone="green">{t("lowest")}</Badge> : null}
              </span>
            </TH>
          ))}
        </TR>
      </THead>
      <TBody>
        {items.map((it) => (
          <TR key={it.id}>
            <TD><span className="font-medium">{it.item_name}</span>{it.specification ? <span className="block text-muted-foreground">{it.specification}</span> : null}</TD>
            <TD className="text-right tabular">{Number(it.quantity).toLocaleString()} {it.unit}</TD>
            {quotations.map((q) => {
              const li = q.items.find((x) => x.pr_item_id === it.id);
              return [
                <TD key={q.id + "p"} className={cell(q)}><Money value={li?.unit_price ?? null} unit={false} /></TD>,
                <TD key={q.id + "s"} className={cell(q)}><Money value={li?.subtotal ?? null} unit={false} /></TD>,
              ];
            })}
          </TR>
        ))}
        {([["subtotal", "subtotal"], ["freight", "freight_cost"], ["otherCost", "other_cost"], ["vatAmount", "vat_amount"]] as const).map(([label, k]) => (
          <TR key={k}>
            <TD colSpan={2} className="text-muted-foreground">{t(label)}{k === "vat_amount" ? "" : ""}</TD>
            {quotations.map((q) => <TD key={q.id} colSpan={2} className={cell(q)}>
              {k === "vat_amount" ? <span className="mr-1 text-muted-foreground">({Number(q.vat_rate)}%)</span> : null}<Money value={q[k]} />
            </TD>)}
          </TR>
        ))}
        <TR className="font-semibold">
          <TD colSpan={2}>{t("totalPayable")}</TD>
          {quotations.map((q) => <TD key={q.id} colSpan={2} className={cell(q)}><Money value={q.total_payable} /></TD>)}
        </TR>
        <TR>
          <TD colSpan={2} className="text-muted-foreground">{t("difference")}</TD>
          {quotations.map((q) => <TD key={q.id} colSpan={2} className={cell(q)}>{min !== null && q.is_comparable ? <Money value={(BigInt(q.total_payable) - min).toString()} /> : "—"}</TD>)}
        </TR>
        {([["leadTime", "delivery_lead_time"], ["paymentTerms", "payment_terms"], ["warranty", "warranty"], ["quotationDate", "quotation_date"], ["contact", "contact_info"]] as const).map(([label, k]) => (
          <TR key={k}>
            <TD colSpan={2} className="text-muted-foreground">{t(label)}</TD>
            {quotations.map((q) => <TD key={q.id} colSpan={2} className={cn(q.id === selectedId && "bg-subtle")}>{q[k] ?? (k === "contact_info" ? [q.supplier?.contact_name, q.supplier?.phone].filter(Boolean).join(" · ") || "—" : "—")}</TD>)}
          </TR>
        ))}
      </TBody>
    </Table>
  );
}
