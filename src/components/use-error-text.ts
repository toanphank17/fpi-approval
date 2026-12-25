"use client";
import { useTranslations } from "next-intl";
import type { ActionError } from "@/lib/errors";

/** Translate a database/action error, expanding validation details (e.g. "ITEMS_REQUIRED;QUOTATIONS_INSUFFICIENT:1/2"). */
export function useErrorText() {
  const te = useTranslations("errors");
  const tv = useTranslations("validation");
  const tdc = useTranslations("docCategory");
  return (e: ActionError) => {
    // unknown codes show the generic message plus the code, so a user can report it
    if (!te.has(e.code as never) || e.code === "UNEXPECTED") return `${te("UNEXPECTED")} (${e.code === "UNEXPECTED" ? e.detail ?? "UNEXPECTED" : e.code})`;
    const base = te(e.code as never);
    if (e.code === "VALIDATION_FAILED" && e.detail) return `${base} ${validationList(e.detail, tv, tdc).join(" ")}`;
    if (e.code === "DOCUMENTS_MISSING" && e.detail) return tv("DOCUMENTS_MISSING", { detail: docNames(e.detail, tdc) });
    return base;
  };
}

/** "vat_invoice,contract" -> "Hóa đơn VAT, Hợp đồng" (document type names as shown in the upload list). */
function docNames(codes: string, tdc?: ReturnType<typeof useTranslations<"docCategory">>): string {
  return codes.split(",").filter(Boolean).map((c) => (tdc?.has(c as never) ? `"${tdc(c as never)}"` : c)).join(", ");
}

export function validationList(detail: string, tv: ReturnType<typeof useTranslations<"validation">>, tdc?: ReturnType<typeof useTranslations<"docCategory">>): string[] {
  return detail.split(";").filter(Boolean).map((part) => {
    const [code, raw] = part.split(":");
    const d = code === "DOCUMENTS_MISSING" && raw ? docNames(raw, tdc) : raw;
    return tv.has(code as never) ? tv(code as never, { detail: d ?? "" } as never) : part;
  });
}
