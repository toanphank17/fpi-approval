"use client";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/misc";
import { Money, DateText } from "@/components/money";
import { RouteBadge, StatusBadge, TypeBadge } from "./badges";
import type { RequestRow } from "@/server/queries";
import { DeleteRequestButton } from "@/components/delete-request-button";
import { requesterName } from "@/lib/requester-name";

const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

/** `currentUserId`: the signed-in user's own drafts get a delete button (Tom, 2026-12-29). */
export function RequestTable({ rows, showType = true, currentUserId }: { rows: RequestRow[]; showType?: boolean; currentUserId?: string }) {
  const t = useTranslations("requests");
  const tc = useTranslations("common");
  const locale = useLocale();
  if (!rows.length) return <EmptyState title={t("empty")} />;
  const mineDraft = (r: RequestRow) => !!currentUserId && r.status === "draft" && r.requester_id === currentUserId;
  const nm = (n: { name_vi: string; name_en: string } | null) => (n ? (locale === "vi" ? n.name_vi : n.name_en) : "—");
  return (
    <>
      {/* desktop / tablet */}
      <div className="hidden md:block">
        <Table>
          <THead>
            <TR>
              <TH>{t("number")}</TH>
              <TH>{t("titleField")}</TH>
              {showType ? <TH>{tc("type")}</TH> : null}
              <TH>{tc("requester")}</TH>
              <TH>{tc("department")}</TH>
              <TH className="text-right">{tc("amount")}</TH>
              <TH>{tc("status")}</TH>
              <TH>{t("currentStage")}</TH>
              <TH>{tc("createdAt")}</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => {
              const stage = one(one(r.instance)?.current_stage ?? null);
              return (
                <TR key={r.id}>
                  <TD className="whitespace-nowrap font-medium"><div className="flex items-center gap-1.5"><Link className="text-primary hover:underline" href={`/requests/${r.id}`}>{r.request_no}</Link>{mineDraft(r) ? <DeleteRequestButton requestId={r.id} requestNo={r.request_no} compact /> : null}</div>{r.po_code ? <span className="block text-[11px] font-normal text-muted-foreground">{r.po_code}</span> : null}</TD>
                  <TD className="max-w-72"><span className="line-clamp-2">{r.title}</span></TD>
                  {showType ? <TD><TypeBadge type={r.request_type} /></TD> : null}
                  <TD className="whitespace-nowrap">{requesterName(r)}</TD>
                  <TD className="whitespace-nowrap text-muted-foreground">{nm(one(r.department))}</TD>
                  <TD className="text-right"><Money value={r.total_amount} /></TD>
                  <TD><div className="flex flex-wrap gap-1"><StatusBadge status={r.status} />{r.route_code ? <RouteBadge route={r.route_code} /> : null}</div></TD>
                  <TD className="whitespace-nowrap text-xs text-muted-foreground">{["in_review", "pending_approval"].includes(r.status) ? nm(stage) : "—"}</TD>
                  <TD className="text-xs text-muted-foreground"><DateText value={r.created_at} /></TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      </div>
      {/* mobile cards */}
      <ul className="divide-y divide-border md:hidden">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={`/requests/${r.id}`} className="block px-3 py-3 hover:bg-subtle/50">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-primary">{r.request_no}{r.po_code ? <span className="ml-1.5 font-normal text-muted-foreground">{r.po_code}</span> : null}</p>
                  <p className="truncate text-sm font-medium">{r.title}</p>
                  <p className="text-xs text-muted-foreground">{requesterName(r)}</p>
                </div>
                <Money value={r.total_amount} className="text-sm font-semibold" />
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1"><StatusBadge status={r.status} />{r.route_code ? <RouteBadge route={r.route_code} /> : null}</div>
            </Link>
            {mineDraft(r) ? <div className="px-3 pb-3"><DeleteRequestButton requestId={r.id} requestNo={r.request_no} compact /></div> : null}
          </li>
        ))}
      </ul>
    </>
  );
}
