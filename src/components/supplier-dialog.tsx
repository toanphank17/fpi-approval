"use client";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, NativeSelect } from "@/components/ui/input";
import { upsertSupplierAction } from "@/server/actions/requests";
import { useErrorText } from "@/components/use-error-text";

type Supplier = { id: string; company_id: string; code: string; name: string; tax_code: string | null; contact_name: string | null; phone: string | null; email: string | null;
  address: string | null; bank_account_no: string | null; bank_name: string | null; is_active: boolean };
const FIELDS = ["name", "code", "tax_code", "contact_name", "phone", "email", "address", "bank_account_no", "bank_name"] as const;
const LABEL: Record<(typeof FIELDS)[number], string> = { name: "name", code: "code", tax_code: "taxCode", contact_name: "contactName", phone: "phone", email: "email", address: "address", bank_account_no: "bankAccount", bank_name: "bankName" };

export function SupplierDialog({ companies, supplier }: { companies: { id: string; code: string }[]; supplier?: Supplier }) {
  const t = useTranslations("supplier");
  const tc = useTranslations("common");
  const tcat = useTranslations("catalog");
  const errorText = useErrorText();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [company, setCompany] = useState(supplier?.company_id ?? companies[0]?.id ?? "");
  const [f, setF] = useState(() => Object.fromEntries(FIELDS.map((k) => [k, (supplier?.[k] as string | null) ?? ""])) as Record<(typeof FIELDS)[number], string>);
  const [active, setActive] = useState(supplier?.is_active ?? true);
  return (
    <>
      {supplier ? <Button size="sm" variant="ghost" onClick={() => setOpen(true)} aria-label={tcat("edit")}><Pencil /></Button>
        : <Button size="sm" onClick={() => setOpen(true)}><Plus />{t("new")}</Button>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={supplier ? tcat("edit") : t("new")} className="max-w-2xl">
          <div className="grid gap-3 sm:grid-cols-2">
            {!supplier && companies.length > 1 ? (
              <Field label={tc("company")} htmlFor="s-company" className="sm:col-span-2">
                <NativeSelect id="s-company" value={company} onChange={(e) => setCompany(e.target.value)}>{companies.map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}</NativeSelect>
              </Field>
            ) : null}
            {FIELDS.map((k) => (
              <Field key={k} label={t(LABEL[k] as "name")} htmlFor={`s-${k}`} className={k === "name" || k === "address" ? "sm:col-span-2" : undefined}>
                <Input id={`s-${k}`} value={f[k]} type={k === "email" ? "email" : "text"} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
              </Field>
            ))}
            {supplier ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />{tcat("activeOnly")}</label> : null}
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>{tc("cancel")}</Button>
            <Button disabled={pending || f.name.trim().length < 2} onClick={() => start(async () => {
              const r = await upsertSupplierAction(company, supplier?.id ?? null, { ...f, ...(supplier ? { is_active: active } : {}) });
              if (!r.ok) { toast.error(errorText(r.error)); return; }
              toast.success(tc("saved")); setOpen(false); router.refresh();
            })}>{pending ? tc("saving") : tc("save")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
