"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/misc";
import { Money } from "@/components/money";
import { toBigIntVnd } from "@/lib/domain/money";
import { vndToEnglishWords, vndToVietnameseWords } from "@/lib/domain/vnd-words";
import { savePaymentAction } from "@/server/actions/requests";
import { useAutosave } from "./use-autosave";
import { SaveIndicator } from "./save-indicator";
import { useEditorBus } from "./editor-bus";

export type PaymentItemInput = { id?: string; key: string; description: string; amount: string; notes: string };
export type PaymentInput = {
  title: string; department_id: string; classification: string; related_purchase_request_id: string; po_reference: string; grn_reference: string;
  invoice_no: string; invoice_date: string; payment_purpose: string; payment_type: "regular" | "advance"; payment_due_date: string;
  payment_method: "bank_transfer" | "cash"; beneficiary_name: string; bank_account_no: string; bank_name: string; supplier_id: string; items: PaymentItemInput[];
};
const SCALARS = ["title", "department_id", "classification", "related_purchase_request_id", "po_reference", "grn_reference", "invoice_no", "invoice_date",
  "payment_purpose", "payment_type", "payment_due_date", "payment_method", "beneficiary_name", "bank_account_no", "bank_name", "supplier_id"] as const;
const CLASSES = ["steel", "carton", "subcontract_sewing", "other"] as const;
const newKey = () => crypto.randomUUID();

export function PaymentEditor({ requestId, initial, lockVersion, editable, departments, suppliers, purchases }: {
  requestId: string; initial: PaymentInput; lockVersion: number; editable: string[];
  departments: { id: string; name_vi: string; name_en: string }[]; suppliers: { id: string; name: string; bank_account_no?: string | null; bank_name?: string | null }[];
  purchases: { id: string; request_no: string; title: string; total_amount: string; classification: string }[];
}) {
  const t = useTranslations("form");
  const tc = useTranslations("common");
  const tcl = useTranslations("classification");
  const tpt = useTranslations("paymentType");
  const tpm = useTranslations("paymentMethod");
  const locale = useLocale();
  const router = useRouter();
  const bus = useEditorBus();
  const [v, setV] = useState<PaymentInput>(initial);
  const can = (f: string) => editable.includes(f);
  const anyEditable = editable.length > 0;

  const fieldsKey = editable.join(",");
  const save = useCallback(async (lock: number, val: PaymentInput) => {
    const allowed = fieldsKey.split(",");
    const canSave = (f: string) => allowed.includes(f);
    const data: Record<string, unknown> = {};
    for (const f of SCALARS) if (canSave(f)) data[f] = val[f];
    if (canSave("items")) data.items = val.items.filter((i) => i.description.trim()).map(({ id, key: _key, ...rest }) => ({ ...(id ? { id } : {}), ...rest, amount: rest.amount || "0" }));
    const r = await savePaymentAction(requestId, lock, data);
    if (r.ok) router.refresh();
    return r;
  }, [requestId, fieldsKey, router]);
  const auto = useAutosave(v, lockVersion, save, anyEditable);
  useEffect(() => bus.register({ flush: auto.flush, getLock: auto.getLock }), [bus, auto.flush, auto.getLock]);
  // Rows saved on the server get ids; adopt them after a refresh so later saves update instead of re-inserting.
  const [seenItems, setSeenItems] = useState(initial.items);
  if (seenItems !== initial.items) {
    setSeenItems(initial.items);
    setV((cur) => {
      let changed = false;
      const items = cur.items.map((i, idx) => { const sid = initial.items[idx]?.id; if (!i.id && sid) { changed = true; return { ...i, id: sid }; } return i; });
      return changed ? { ...cur, items } : cur;
    });
  }

  const total = useMemo(() => v.items.reduce((s, i) => { try { return s + toBigIntVnd(i.amount || 0); } catch { return s; } }, BigInt(0)), [v.items]);
  const set = <K extends keyof PaymentInput>(k: K, val: PaymentInput[K]) => setV((c) => ({ ...c, [k]: val }));
  const setItem = (key: string, patch: Partial<PaymentItemInput>) => set("items", v.items.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  const digits = (s: string) => s.replace(/\D/g, "");
  const words = locale === "vi" ? vndToVietnameseWords(total.toString()) : vndToEnglishWords(total.toString());

  const input = (f: (typeof SCALARS)[number], label: string, props: React.ComponentProps<"input"> = {}) => (
    <Field label={label} htmlFor={`p-${f}`}>
      <Input id={`p-${f}`} value={v[f] as string} disabled={!can(f)} onChange={(e) => set(f, e.target.value as never)} {...props} />
    </Field>
  );

  return (
    <>
      <Card>
        <CardHeader><CardTitle>{t("general")}</CardTitle><SaveIndicator state={auto.state} savedAt={auto.savedAt} error={auto.error} /></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label={t("title")} htmlFor="p-title" className="sm:col-span-2">
            <Input id="p-title" value={v.title} maxLength={200} disabled={!can("title")} onChange={(e) => set("title", e.target.value)} />
          </Field>
          <Field label={tc("department")} htmlFor="p-dept" hint={t("departmentHint")}>
            <NativeSelect id="p-dept" value={v.department_id} disabled={!can("department_id")} onChange={(e) => set("department_id", e.target.value)}>
              {departments.map((d) => <option key={d.id} value={d.id}>{locale === "vi" ? d.name_vi : d.name_en}</option>)}
            </NativeSelect>
          </Field>
          {input("po_reference", t("poReference"), { maxLength: 100 })}
          <Field label={t("relatedPurchase")} htmlFor="p-rel" className="sm:col-span-2">
            <NativeSelect id="p-rel" value={v.related_purchase_request_id} disabled={!can("related_purchase_request_id")} onChange={(e) => {
              const pr = purchases.find((p) => p.id === e.target.value);
              setV((c) => ({ ...c, related_purchase_request_id: e.target.value, ...(pr && can("classification") ? { classification: pr.classification } : {}) }));
              if (pr) bus.emit({ classification: pr.classification });
            }}>
              <option value="">{t("selectPurchase")}</option>
              {purchases.map((p) => <option key={p.id} value={p.id}>{p.request_no} · {p.title}</option>)}
            </NativeSelect>
          </Field>
          <Field label={t("paymentPurpose")} htmlFor="p-purpose" className="sm:col-span-2">
            <Textarea id="p-purpose" value={v.payment_purpose} maxLength={2000} disabled={!can("payment_purpose")} onChange={(e) => set("payment_purpose", e.target.value)} />
          </Field>
          <Field label={t("paymentType")} htmlFor="p-type">
            <NativeSelect id="p-type" value={v.payment_type} disabled={!can("payment_type")} onChange={(e) => set("payment_type", e.target.value as PaymentInput["payment_type"])}>
              <option value="regular">{tpt("regular")}</option><option value="advance">{tpt("advance")}</option>
            </NativeSelect>
          </Field>
          {input("grn_reference", t("grnReference"), { maxLength: 100 })}
          {input("invoice_no", t("invoiceNo"), { maxLength: 100 })}
          {input("invoice_date", t("invoiceDate"), { type: "date" })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("paymentItems")}</CardTitle></CardHeader>
        <CardContent>
          {!can("items") ? <Alert tone="info" className="mb-3">{t("readOnly")}</Alert> : null}
          <div className="hidden grid-cols-[2.5rem_1fr_10rem_1fr_2.5rem] gap-2 border-b border-border pb-1 text-xs font-medium text-muted-foreground sm:grid">
            <span>STT</span><span>{t("description")}</span><span className="text-right">{tc("amount")} (VND)</span><span>{tc("notes")}</span><span />
          </div>
          <div className="mt-2 flex flex-col gap-2">
            {v.items.map((i, idx) => (
              <div key={i.key} className="grid grid-cols-[2.5rem_1fr_10rem_2.5rem] items-start gap-2 sm:grid-cols-[2.5rem_1fr_10rem_1fr_2.5rem]">
                <span className="pt-2 text-sm text-muted-foreground">{idx + 1}</span>
                <Input aria-label={t("description")} placeholder={t("description")} value={i.description} maxLength={500} disabled={!can("items")} onChange={(e) => setItem(i.key, { description: e.target.value })} />
                <Input aria-label={tc("amount")} inputMode="numeric" className="text-right" value={i.amount} disabled={!can("items")} onChange={(e) => setItem(i.key, { amount: digits(e.target.value) })} />
                <Input aria-label={tc("notes")} placeholder={tc("notes")} className="hidden sm:block" value={i.notes} maxLength={500} disabled={!can("items")} onChange={(e) => setItem(i.key, { notes: e.target.value })} />
                {can("items") ? <Button size="icon" variant="ghost" aria-label={tc("remove")} onClick={() => set("items", v.items.filter((x) => x.key !== i.key))}><Trash2 /></Button> : <span />}
              </div>
            ))}
          </div>
          {can("items") ? <Button className="mt-3" variant="outline" size="sm" onClick={() => set("items", [...v.items, { key: newKey(), description: "", amount: "0", notes: "" }])}><Plus />{t("addItem")}</Button> : null}
          <dl className="mt-4 grid gap-2 border-t border-border pt-3 text-sm sm:grid-cols-[14rem_1fr]">
            <dt className="text-muted-foreground">{t("totalFigures")}</dt><dd><Money value={total.toString()} className="font-semibold" /></dd>
            <dt className="text-muted-foreground">{t("amountWords")}</dt><dd className="italic">{words}</dd>
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">{t("supportingDocsHint")}</p>

          <h3 className="mt-5 mb-2 text-sm font-semibold">{t("paymentMethodSection")}</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("paymentMethod")} htmlFor="p-method">
              <NativeSelect id="p-method" value={v.payment_method} disabled={!can("payment_method")} onChange={(e) => set("payment_method", e.target.value as PaymentInput["payment_method"])}>
                <option value="bank_transfer">{tpm("bank_transfer")}</option><option value="cash">{tpm("cash")}</option>
              </NativeSelect>
            </Field>
            {input("payment_due_date", t("dueDate"), { type: "date" })}
            <Field label={t("supplier")} htmlFor="p-sup">
              <NativeSelect id="p-sup" value={v.supplier_id} disabled={!can("supplier_id")} onChange={(e) => {
                const s = suppliers.find((x) => x.id === e.target.value);
                setV((c) => ({ ...c, supplier_id: e.target.value,
                  ...(s && !c.beneficiary_name && can("beneficiary_name") ? { beneficiary_name: s.name } : {}),
                  ...(s?.bank_account_no && !c.bank_account_no && can("bank_account_no") ? { bank_account_no: s.bank_account_no } : {}),
                  ...(s?.bank_name && !c.bank_name && can("bank_name") ? { bank_name: s.bank_name } : {}) }));
              }}>
                <option value="">{t("selectSupplier")}</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </NativeSelect>
            </Field>
            {input("beneficiary_name", t("beneficiary"), { maxLength: 300 })}
            {input("bank_account_no", t("bankAccount"), { maxLength: 50 })}
            {input("bank_name", t("bankName"), { maxLength: 200 })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>{t("approvalSection_payment")}</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label={t("classification")} htmlFor="p-cls" hint={t("classificationHint")}>
            <NativeSelect id="p-cls" value={v.classification} disabled={!can("classification")} onChange={(e) => { set("classification", e.target.value); bus.emit({ classification: e.target.value }); }}>
              {CLASSES.map((c) => <option key={c} value={c}>{tcl(c)}</option>)}
            </NativeSelect>
          </Field>
          <div className="text-sm">
            <p className="text-muted-foreground">{tc("amount")}</p>
            <Money value={total.toString()} className="font-semibold" />
            <p className="mt-2 text-muted-foreground">{t("routeHint")}</p>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
