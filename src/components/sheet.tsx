import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/* Building blocks for the paper-form look of the ĐNMH / ĐNTT Excel templates (used for viewing and for entry). */

export type SheetCompany = { name_vi: string; name_en: string } | null | undefined;

export function Sheet({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("rounded-md border border-border bg-white p-3 text-slate-900 shadow-sm sm:p-5", className)}>{children}</div>;
}

export function SheetHeader({ company, vi, en, aside }: { company: SheetCompany; vi: string; en: string; aside?: ReactNode }) {
  return (
    <div className="relative text-center">
      {aside ? <div className="mb-1 flex justify-end text-xs">{aside}</div> : null}
      <p className="text-sm font-bold uppercase">{company?.name_vi}</p>
      <p className="text-xs font-semibold uppercase">{company?.name_en}</p>
      <p className="text-xs">----- o O o -----</p>
      <p className="mt-3 text-lg font-bold">{vi}</p>
      <p className="text-sm font-semibold">{en}</p>
    </div>
  );
}

export function SheetSection({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mt-5 mb-1.5 flex flex-wrap items-end justify-between gap-2">
      <h3 className="text-sm font-bold">{children}</h3>
      {aside}
    </div>
  );
}

export function Lbl({ vi, en, className, colSpan, htmlFor }: { vi: string; en?: string; className?: string; colSpan?: number; htmlFor?: string }) {
  const text = <>{vi}{en ? <span className="block font-normal text-slate-600">{en}</span> : null}</>;
  return (
    <th scope="row" colSpan={colSpan} className={cn("break-words border border-slate-400 bg-slate-50 px-1.5 py-1 text-left align-top text-xs font-semibold", className)}>
      {htmlFor ? <label htmlFor={htmlFor} className="block cursor-pointer">{text}</label> : text}
    </th>
  );
}

export function Val({ children, className, colSpan }: { children?: ReactNode; className?: string; colSpan?: number }) {
  return <td colSpan={colSpan} className={cn("break-words border border-slate-400 px-1.5 py-1 align-top text-[13px]", className)}>{children}</td>;
}

export function Head({ vi, en, className }: { vi: string; en?: string; className?: string }) {
  return (
    <th scope="col" className={cn("break-words border border-slate-400 bg-slate-200 px-1 py-1 text-center text-[11px] font-bold leading-tight", className)}>
      {vi}{en ? <span className="block font-semibold">{en}</span> : null}
    </th>
  );
}

/** Cell used for entry: the input fills the cell, with no box of its own. */
export function EditCell({ children, className, colSpan }: { children?: ReactNode; className?: string; colSpan?: number }) {
  return <td colSpan={colSpan} className={cn("border border-slate-400 p-0 align-top text-[13px] focus-within:bg-amber-50 focus-within:outline-2 focus-within:-outline-offset-2 focus-within:outline-emerald-600", className)}>{children}</td>;
}
export const cellInput = "block w-full min-w-0 bg-transparent px-1.5 py-1.5 text-[13px] outline-none placeholder:text-slate-400 disabled:cursor-not-allowed disabled:text-slate-700";

/** Approval columns of the template for a route (the sign-off block before anyone has signed). */
export function routeColumns(type: "purchase" | "payment", route: string | null): { vi: string; en: string; hideInPrint?: boolean }[] {
  const base = type === "purchase"
    ? [{ vi: "Người đề xuất", en: "Requester" }, { vi: "Giám đốc nhà máy", en: "Factory Manager" }]
    : [{ vi: "Người đề nghị", en: "Requester" }, { vi: "Kế toán nhà máy", en: "Factory Accountant" }, { vi: "Giám đốc nhà máy", en: "Factory Director" }];
  const fc = { vi: "FPI (FC) kiểm tra", en: "FPI (FC) check" };
  const fpi = { vi: "FPI duyệt", en: "FPI approval" };
  const cfo = { vi: "CFO phê duyệt", en: "CFO approval", hideInPrint: true };
  // fallback only: the edit page passes the columns of the active workflow versions
  if (type === "payment") {
    if (route === "S") return [...base, fpi, fc];
    if (route === "A" || route === "B") return [...base, fpi, cfo, { vi: "Giám đốc Đại Phát duyệt", en: "Đại Phát Director approval" }, fc];
    return base;
  }
  // Tom (2026-12-31): no "FPI duyệt" step on ĐNMH S and B any more
  if (route === "S" || route === "B") return [...base, cfo, { vi: "Giám đốc Lại Mai Thùy phê duyệt", en: "Director Lai Mai Thuy approval" }, fc];
  if (route === "A") return [...base, fc];
  return base;
}

/** The template's route formula: S for steel, carton and subcontracted sewing; otherwise A below the threshold, B from it. */
export function predictRoute(classification: string, amount: bigint, threshold: bigint): "S" | "A" | "B" | null {
  if (["steel", "carton", "subcontract_sewing"].includes(classification)) return "S";
  if (amount <= BigInt(0)) return null;
  return amount < threshold ? "A" : "B";
}

/** Class for a sign-off column left off every form, on screen and in print (the CFO step; Tom, 2026-12-25). */
export const printHidden = (c: { hideInPrint?: boolean }) => (c.hideInPrint ? "hidden" : "");

export function SignOffPreview({ cols }: { cols: { vi: string; en: string; hideInPrint?: boolean }[] }) {
  return (
    <table className="mt-2 w-full table-fixed border-collapse">
      <thead><tr>{cols.map((c, i) => <Head key={i} vi={c.vi} en={c.en} className={printHidden(c)} />)}</tr></thead>
      <tbody>
        <tr>{cols.map((c, i) => <td key={i} className={cn("h-14 border border-slate-400 text-center align-middle text-[11px] text-slate-500", printHidden(c))}>Ký / Sign-off</td>)}</tr>
        <tr>{cols.map((c, i) => <td key={i} className={cn("border border-slate-400 px-1 py-1 text-[11px]", printHidden(c))}>Ngày / Date ___/___/___</td>)}</tr>
      </tbody>
    </table>
  );
}
