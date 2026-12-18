"use client";
import { useTranslations } from "next-intl";
import type { ActionError } from "@/lib/errors";

/** Translate a database/action error, expanding validation details (e.g. "ITEMS_REQUIRED;QUOTATIONS_INSUFFICIENT:1/2"). */
export function useErrorText() {
  const te = useTranslations("errors");
  const tv = useTranslations("validation");
  return (e: ActionError) => {
    // unknown codes show the generic message plus the code, so a user can report it
    if (!te.has(e.code as never) || e.code === "UNEXPECTED") return `${te("UNEXPECTED")} (${e.code === "UNEXPECTED" ? e.detail ?? "UNEXPECTED" : e.code})`;
    const base = te(e.code as never);
    if (e.code === "VALIDATION_FAILED" && e.detail) return `${base} ${validationList(e.detail, tv).join(" ")}`;
    if (e.code === "DOCUMENTS_MISSING" && e.detail) return `${base} (${e.detail})`;
    return base;
  };
}

export function validationList(detail: string, tv: ReturnType<typeof useTranslations<"validation">>): string[] {
  return detail.split(";").filter(Boolean).map((part) => {
    const [code, d] = part.split(":");
    return tv.has(code as never) ? tv(code as never, { detail: d ?? "" } as never) : part;
  });
}
