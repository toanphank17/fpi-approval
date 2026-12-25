"use client";
import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { createRequestAction } from "@/server/actions/requests";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { useErrorText } from "@/components/use-error-text";

export function NewRequestForm({ type, options, poSuggest = {} }: { type: "purchase" | "payment"; options: { companyId: string; departmentId: string; label: string }[]; poSuggest?: Record<string, string> }) {
  const t = useTranslations("form");
  const tc = useTranslations("common");
  const tcl = useTranslations("classification");
  const [state, action, pending] = useActionState(createRequestAction, undefined);
  const [sel, setSel] = useState(0);
  const [cls, setCls] = useState("other");
  const errorText = useErrorText();
  const o = options[sel];
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="type" value={type} />
      <input type="hidden" name="company" value={o?.companyId ?? ""} />
      <input type="hidden" name="department" value={o?.departmentId ?? ""} />
      <Field label={`${tc("company")} / ${tc("department")}`} htmlFor="unit" hint={t("departmentHint")}>
        <NativeSelect id="unit" value={sel} onChange={(e) => setSel(Number(e.target.value))} required>
          {options.map((x, i) => <option key={x.departmentId} value={i}>{x.label}</option>)}
        </NativeSelect>
      </Field>
      <Field label={t("title")} htmlFor="title">
        <Input id="title" name="title" required minLength={3} maxLength={200} />
      </Field>
      <Field label={t("classification")} htmlFor="classification" hint={t("classificationHint")}>
        <NativeSelect id="classification" name="classification" value={cls} onChange={(e) => setCls(e.target.value)}>
          {(["steel", "carton", "subcontract_sewing", "other"] as const).map((c) => <option key={c} value={c}>{tcl(c)}</option>)}
        </NativeSelect>
      </Field>
      {type === "purchase" ? (
        <Field label={t("poCode")} htmlFor="po_code" hint={t("poCodeHint", { example: poSuggest[cls] ?? "261225_THEP_001_DNMH" })}>
          <Input id="po_code" name="po_code" required autoComplete="off" className="font-mono uppercase"
            pattern="[0-9]{6}_(THEP|THUNG|MAY|KHAC|thep|thung|may|khac)_[0-9]{3}_(DNMH|dnmh)" placeholder={poSuggest[cls] ?? "YYMMDD_THEP_001_DNMH"} />
        </Field>
      ) : null}
      {state && !state.ok ? <Alert tone="error">{errorText(state.error)}</Alert> : null}
      <div><Button type="submit" disabled={pending || !o}>{t("createDraft")}</Button></div>
    </form>
  );
}
