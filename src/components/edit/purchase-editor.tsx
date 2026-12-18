"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/misc";
import { Money } from "@/components/money";
import { lineSubtotal } from "@/lib/domain/money";
import { savePurchaseAction } from "@/server/actions/requests";
import { useAutosave } from "./use-autosave";
import { SaveIndicator } from "./save-indicator";
import { useEditorBus } from "./editor-bus";

export type PurchaseItemInput = { id?: string; key: string; item_code: string; item_name: string; specification: string; unit: string; quantity: string; unit_price: string; notes: string };
export type PurchaseInput = { title: string; department_id: string; classification: string; required_delivery_date: string; delivery_location: string; purpose: string; items: PurchaseItemInput[] };

const CLASSES = ["steel", "carton", "subcontract_sewing", "other"] as const;
const newKey = () => (typeof crypto !== "undefined" ? crypto.randomUUID() : String(Math.random()));

export function PurchaseEditor({ requestId, initial, lockVersion, editable, departments, quotations }: {
  requestId: string; initial: PurchaseInput; lockVersion: number; editable: string[];
  departments: { id: string; name_vi: string; name_en: string }[];
  /** section 3 of the form (quotation comparison), rendered between the items and the approval section */
  quotations?: React.ReactNode;
}) {
  const t = useTranslations("form");
  const tc = useTranslations("common");
  const tcl = useTranslations("classification");
  const locale = useLocale();
  const router = useRouter();
  const bus = useEditorBus();
  const [v, setV] = useState<PurchaseInput>(initial);
  const can = (f: string) => editable.includes(f);
  const anyEditable = editable.some((f) => ["title", "department_id", "classification", "required_delivery_date", "delivery_location", "purpose", "items"].includes(f));

  const fieldsKey = editable.join(",");
  const save = useCallback(async (lock: number, val: PurchaseInput) => {
    const allowed = fieldsKey.split(",");
    const canSave = (f: string) => allowed.includes(f);
    const data: Record<string, unknown> = {};
    for (const f of ["title", "department_id", "classification", "required_delivery_date", "delivery_location", "purpose"] as const) if (canSave(f)) data[f] = val[f];
    if (canSave("items")) data.items = val.items.filter((i) => i.item_name.trim() || i.unit.trim()).map(({ id, key: _key, ...rest }) => ({ ...(id ? { id } : {}), ...rest, quantity: rest.quantity || "0", unit_price: rest.unit_price || "0" }));
    const r = await savePurchaseAction(requestId, lock, data);
    if (r.ok) router.refresh();
    return r;
  }, [requestId, fieldsKey, router]);

  const auto = useAutosave(v, lockVersion, save, anyEditable);
  useEffect(() => bus.register({ flush: auto.flush, getLock: auto.getLock }), [bus, auto.flush, auto.getLock]);

  // Items saved on the server get ids; pick them up after refresh so quotation lines can reference them.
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

  const total = useMemo(() => v.items.reduce((s, i) => { try { return s + lineSubtotal(i.quantity || 0, i.unit_price || 0); } catch { return s; } }, BigInt(0)), [v.items]);
  const set = <K extends keyof PurchaseInput>(k: K, val: PurchaseInput[K]) => setV((c) => ({ ...c, [k]: val }));
  const setItem = (key: string, patch: Partial<PurchaseItemInput>) => set("items", v.items.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  const num = (s: string) => s.replace(/[^\d.]/g, "");

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{t("general")}</CardTitle>
          <SaveIndicator state={auto.state} savedAt={auto.savedAt} error={auto.error} />
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label={t("title")} htmlFor="title" className="sm:col-span-2">
            <Input id="title" value={v.title} maxLength={200} disabled={!can("title")} onChange={(e) => set("title", e.target.value)} />
          </Field>
          <Field label={tc("department")} htmlFor="dept" hint={t("departmentHint")}>
            <NativeSelect id="dept" value={v.department_id} disabled={!can("department_id")} onChange={(e) => set("department_id", e.target.value)}>
              {departments.map((d) => <option key={d.id} value={d.id}>{locale === "vi" ? d.name_vi : d.name_en}</option>)}
            </NativeSelect>
          </Field>
          <Field label={t("requiredDate")} htmlFor="rdd">
            <Input id="rdd" type="date" value={v.required_delivery_date} disabled={!can("required_delivery_date")} onChange={(e) => set("required_delivery_date", e.target.value)} />
          </Field>
          <Field label={t("deliveryLocation")} htmlFor="loc">
            <Input id="loc" value={v.delivery_location} maxLength={300} disabled={!can("delivery_location")} onChange={(e) => set("delivery_location", e.target.value)} />
          </Field>
          <Field label={t("purpose")} htmlFor="purpose" className="sm:col-span-2">
            <Textarea id="purpose" value={v.purpose} maxLength={2000} disabled={!can("purpose")} onChange={(e) => set("purpose", e.target.value)} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("items")}</CardTitle>
          <span className="text-sm">{t("estimatedTotal")}: <Money value={total.toString()} className="font-semibold" /></span>
        </CardHeader>
        <CardContent>
          {!can("items") ? <Alert tone="info" className="mb-3">{t("readOnly")}</Alert> : null}
          <Table className="text-sm">
            <THead><TR>
              <TH className="w-8">STT</TH><TH className="min-w-28">{t("itemCode")}</TH><TH className="min-w-48">{t("itemName")}</TH><TH className="min-w-40">{t("specification")}</TH>
              <TH className="min-w-20">{t("unit")}</TH><TH className="min-w-24 text-right">{t("quantity")}</TH><TH className="min-w-36 text-right">{t("unitPrice")}</TH><TH className="w-36 text-right">{t("subtotal")}</TH><TH className="w-10" />
            </TR></THead>
            <TBody>
              {v.items.map((i, idx) => {
                let sub = "0"; try { sub = lineSubtotal(i.quantity || 0, i.unit_price || 0).toString(); } catch { /* invalid input */ }
                return (
                  <TR key={i.key}>
                    <TD className="text-muted-foreground">{idx + 1}</TD>
                    <TD><Input aria-label={t("itemCode")} value={i.item_code} maxLength={50} disabled={!can("items")} onChange={(e) => setItem(i.key, { item_code: e.target.value })} /></TD>
                    <TD><Input aria-label={t("itemName")} value={i.item_name} maxLength={300} disabled={!can("items")} onChange={(e) => setItem(i.key, { item_name: e.target.value })} /></TD>
                    <TD><Input aria-label={t("specification")} value={i.specification} maxLength={500} disabled={!can("items")} onChange={(e) => setItem(i.key, { specification: e.target.value })} /></TD>
                    <TD><Input aria-label={t("unit")} value={i.unit} maxLength={30} disabled={!can("items")} onChange={(e) => setItem(i.key, { unit: e.target.value })} /></TD>
                    <TD><Input aria-label={t("quantity")} inputMode="decimal" className="text-right" value={i.quantity} disabled={!can("items")} onChange={(e) => setItem(i.key, { quantity: num(e.target.value) })} /></TD>
                    <TD><Input aria-label={t("unitPrice")} inputMode="decimal" className="text-right" value={i.unit_price} disabled={!can("items")} onChange={(e) => setItem(i.key, { unit_price: num(e.target.value) })} /></TD>
                    <TD className="text-right"><Money value={sub} unit={false} /></TD>
                    <TD>{can("items") ? <Button size="icon" variant="ghost" aria-label={tc("remove")} onClick={() => set("items", v.items.filter((x) => x.key !== i.key))}><Trash2 /></Button> : null}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
          {can("items") ? (
            <Button className="mt-3" variant="outline" size="sm" onClick={() => set("items", [...v.items, { key: newKey(), item_code: "", item_name: "", specification: "", unit: "", quantity: "1", unit_price: "0", notes: "" }])}>
              <Plus />{t("addItem")}
            </Button>
          ) : null}
        </CardContent>
      </Card>

      {quotations}

      <Card>
        <CardHeader><CardTitle>{t("approvalSection_purchase")}</CardTitle></CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label={t("classification")} htmlFor="cls" hint={t("classificationHint")}>
            <NativeSelect id="cls" value={v.classification} disabled={!can("classification")} onChange={(e) => { set("classification", e.target.value); bus.emit({ classification: e.target.value }); }}>
              {CLASSES.map((c) => <option key={c} value={c}>{tcl(c)}</option>)}
            </NativeSelect>
          </Field>
          <p className="self-end text-sm text-muted-foreground">{t("routeHint")}</p>
        </CardContent>
      </Card>
    </>
  );
}
