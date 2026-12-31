import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";
import { requireSession } from "@/server/session";
import { getRequestBundle } from "@/server/request-bundle";
import { getRefData, pick, one } from "@/server/queries";
import { createClient } from "@/lib/supabase/server";
import { activeRouteColumns } from "@/server/route-columns";
import { requestNoSuggestions } from "@/server/po-code";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert } from "@/components/ui/misc";
import { buttonVariants } from "@/components/ui/button";
import { StatusBadge, TypeBadge } from "@/components/requests/badges";
import { DocumentsPanel } from "@/components/detail/documents-panel";
import { EditorBusProvider } from "@/components/edit/editor-bus";
import { PurchaseEditor } from "@/components/edit/purchase-editor";
import { ImportExcelButton, ImportResult } from "@/components/edit/import-excel";
import { PaymentEditor, type PurchaseOption } from "@/components/edit/payment-editor";
import { QuotationsEditor } from "@/components/edit/quotations-editor";
import { EditSubmit } from "@/components/edit/edit-submit";
import { formatDate } from "@/lib/domain/format";
import { DeleteRequestButton } from "@/components/delete-request-button";
import { requesterName } from "@/lib/requester-name";

export default async function EditRequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ imported?: string; w?: string; no?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const session = await requireSession();
  const b = await getRequestBundle(id);
  if (!b) notFound();
  if (!b.ctx || (b.ctx.fields.length === 0 && !b.ctx.can_upload)) redirect(`/requests/${id}`);
  const locale = await getLocale();
  const t = await getTranslations("form");
  const td = await getTranslations("detail");
  const ref = await getRefData();
  const supabase = await createClient();
  const r = b.req;
  const { company_id: companyId, department_id: deptId } = r as unknown as { company_id: string; department_id: string };
  const isPurchase = r.request_type === "purchase";
  const isRequester = b.ctx.party === "requester";

  const [{ data: suppliers }, { data: purchases }, { data: settings }] = await Promise.all([
    supabase.from("suppliers").select("id, name, bank_account_no, bank_name").eq("company_id", companyId).eq("is_active", true).order("name"),
    isPurchase ? Promise.resolve({ data: [] }) : supabase.from("requests").select("id, request_no, title, total_amount, classification, po_code")
      .eq("request_type", "purchase").eq("company_id", companyId).eq("requester_id", r.requester_id).in("status", ["approved", "in_execution", "completed"]).order("created_at", { ascending: false }).limit(200),
    supabase.from("system_settings").select("key, value").in("key", ["routine_threshold_vnd", "min_quotations_below", "min_quotations_at_or_above"]),
  ]);
  // Tom (2026-12-25): linking an approved ĐNMH fills in what it already holds (title, purpose, PO, supplier, amount)
  const purchaseIds = (purchases ?? []).map((p) => p.id);
  const [{ data: prRows }, { data: quoteRows }] = purchaseIds.length ? await Promise.all([
    supabase.from("purchase_requests").select("request_id, purpose, selected_quotation_id").in("request_id", purchaseIds),
    supabase.from("supplier_quotations").select("id, request_id, supplier_id").in("request_id", purchaseIds),
  ]) : [{ data: [] }, { data: [] }];
  // what other sent ĐNTTs already ask for each ĐNMH (0 until payment_many_purchases.sql runs)
  const { data: usedRows } = !isPurchase && purchaseIds.length
    ? await supabase.rpc("purchases_remaining", { p_purchases: purchaseIds, p_payment: id }) : { data: [] };
  const purchaseOptions = (purchases ?? []).map((p) => {
    const pr = (prRows ?? []).find((x) => x.request_id === p.id);
    const q = (quoteRows ?? []).find((x) => x.id === pr?.selected_quotation_id);
    const used = ((usedRows ?? []) as { purchase_id: string; used: string }[]).find((x) => x.purchase_id === p.id)?.used ?? "0";
    return { ...p, purpose: (pr?.purpose as string | null) ?? "", supplier_id: (q?.supplier_id as string | null) ?? "", used: String(used) };
  });
  const setting = (k: string, d: number) => Number((settings ?? []).find((s) => s.key === k)?.value ?? d);
  const memberDepts = new Set(session.memberships.filter((m) => m.companyId === companyId).map((m) => m.departmentId));
  // a membership with no department covers every department of the company (same choice as on the create page)
  const departments = ref.departments.filter((d) => d.company_id === companyId && ((d.is_active && (memberDepts.has(null) || memberDepts.has(d.id))) || d.id === deptId));
  const company = ref.companies.find((c) => c.id === companyId);
  // every form is headed with Đại Phát (Tom, 2026-12-24)
  const formCompany = ref.companies.find((c) => c.code === "DAI_PHAT") ?? company;

  const pr = b.purchase as Record<string, string | boolean | null> | null;
  const sheetBase = {
    company: formCompany ? { name_vi: formCompany.name_vi, name_en: formCompany.name_en } : null,
    requestNo: r.request_no, requestDate: formatDate(r.request_date ?? r.created_at, "vi"),
    requester: requesterName(r), requesterAccount: one(r.requester)?.full_name ?? "",
    requesterEditable: isRequester && ["draft", "returned"].includes(r.status),
    threshold: String(setting("routine_threshold_vnd", 50000000)),
    routeCols: await activeRouteColumns(supabase, isPurchase ? "purchase" : "payment"),
  };
  const selectedQuote = b.quotations.find((q) => q.id === pr?.selected_quotation_id);
  const pay = b.payment as Record<string, string | null> | null;

  return (
    <EditorBusProvider initialClassification={r.classification} initialLock={r.lock_version}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <Link href={`/requests/${id}`} className="mb-1 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary"><ArrowLeft className="size-3" />{t("backToDetail")}</Link>
          <div className="flex flex-wrap items-center gap-2">
            <TypeBadge type={r.request_type} /><StatusBadge status={r.status} />
            <h1 className="text-xl font-semibold tracking-tight">{t("editTitle", { no: r.request_no })}</h1>
          </div>
          <p className="text-sm text-muted-foreground">{pick(one(r.company), locale)} · {td("revisionN", { n: r.current_revision })}</p>
        </div>
        {r.status === "draft" && isRequester ? <DeleteRequestButton requestId={id} requestNo={r.request_no} redirectTo="/requests?scope=mine" /> : null}
      </div>
      {r.status === "returned" && isRequester ? <Alert tone="warning" className="mb-3">{td("returnedNotice")}</Alert> : null}
      {!isRequester ? <Alert tone="info" className="mb-3">{td("assigneeEditNotice")}</Alert> : null}
      {sp.imported ? <ImportResult warnings={(sp.w ?? "").split(",").filter((x) => /^[A-Z_]+(:\d+)?$/.test(x))} requestNo={sp.no && /^DNMH_\d{6}_[A-Z]+_\d{3}$/.test(sp.no) ? sp.no : null} /> : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-4">
          {isPurchase ? (
            <>
              {isRequester && ["draft", "returned"].includes(r.status) && b.ctx.fields.includes("items") ? <ImportExcelButton requestId={id} /> : null}
              <PurchaseEditor requestId={id} lockVersion={r.lock_version} editable={b.ctx.fields} departments={departments}
                sheet={{ ...sheetBase, quoteTotal: selectedQuote ? String(selectedQuote.total_payable) : null,
                  poEditable: isRequester && ["draft", "returned"].includes(r.status), noSuggest: await requestNoSuggestions(supabase) }}
                quotations={<QuotationsEditor requestId={id} companyId={companyId} items={b.items} quotations={b.quotations} suppliers={(suppliers ?? []).map((s) => ({ id: s.id, name: s.name }))}
                selectedId={(pr?.selected_quotation_id as string) ?? null} selectionReason={(pr?.selection_reason as string) ?? ""} confirmedAt={(pr?.quotation_confirmed_at as string) ?? null}
                exception={!!pr?.quotation_exception} exceptionReason={(pr?.quotation_exception_reason as string) ?? ""} exceptionAllowed={!!company?.quotation_exception_enabled}
                canEdit={b.ctx.fields.includes("quotations") && isRequester} canException={b.ctx.fields.includes("quotation_exception") && isRequester}
                threshold={String(setting("routine_threshold_vnd", 50000000))} minBelow={setting("min_quotations_below", 2)} minAtOrAbove={setting("min_quotations_at_or_above", 3)} />}
                initial={{
                  requester_name: requesterName(r), title: r.title, department_id: deptId, classification: r.classification, po_code: (r as { po_code?: string | null }).po_code ?? "", request_no: r.request_no,
                  required_delivery_date: (pr?.required_delivery_date as string) ?? "", delivery_location: (pr?.delivery_location as string) ?? "", purpose: (pr?.purpose as string) ?? "",
                  items: b.items.map((i) => ({ id: i.id, key: i.id, item_code: i.item_code ?? "", item_name: i.item_name, specification: i.specification ?? "", unit: i.unit,
                    quantity: String(Number(i.quantity)), unit_price: String(Number(i.unit_price)), notes: i.notes ?? "" })),
                }} />

            </>
          ) : (
            <PaymentEditor requestId={id} lockVersion={r.lock_version} editable={b.ctx.fields} departments={departments}
              sheet={{ ...sheetBase, documents: b.documents.filter((d) => !d.is_removed).flatMap((d) => d.versions.filter((x) => x.status === "active").map((x) => x.original_filename)) }}
              suppliers={suppliers ?? []} purchases={purchaseOptions as PurchaseOption[]}
              initial={{
                requester_name: requesterName(r), title: r.title, department_id: deptId, classification: r.classification,
                related_purchase_request_id: pay?.related_purchase_request_id ?? "", po_reference: pay?.po_reference ?? "", grn_reference: pay?.grn_reference ?? "",
                invoice_no: pay?.invoice_no ?? "", invoice_date: pay?.invoice_date ?? "", payment_purpose: pay?.payment_purpose ?? "",
                payment_type: (pay?.payment_type as "regular") ?? "regular", payment_due_date: pay?.payment_due_date ?? "",
                payment_method: (pay?.payment_method as "bank_transfer") ?? "bank_transfer", beneficiary_name: pay?.beneficiary_name ?? "",
                bank_account_no: pay?.bank_account_no ?? "", bank_name: pay?.bank_name ?? "", supplier_id: pay?.supplier_id ?? "",
                purchase_ids: b.purchaseLinks.map((l) => l.purchase_request_id),
                items: b.paymentItems.map((i) => ({ id: i.id, key: i.id, description: i.description, amount: String(Number(i.amount)), notes: i.notes ?? "",
                  ...(i.purchase_request_id ?? (b.purchaseLinks.length === 1 ? b.purchaseLinks[0].purchase_request_id : null)
                    ? { purchase_request_id: (i.purchase_request_id ?? b.purchaseLinks[0].purchase_request_id) as string } : {}) })),
              }} />
          )}
          <Card>
            <CardHeader><CardTitle>{td("documents")}</CardTitle></CardHeader>
            <CardContent>
              <DocumentsPanel requestId={id} documents={b.documents} categories={ref.categories} canUpload={b.ctx.can_upload} canReplace={b.ctx.can_replace}
                defaultCategory="other" />
            </CardContent>
          </Card>
        </div>
        <aside className="flex flex-col gap-4">
          <Card className="lg:sticky lg:top-20">
            <CardContent>
              <EditSubmit requestId={id} resubmit={r.status === "returned"} errors={isRequester ? b.submission?.errors ?? [] : []} route={b.submission?.route ?? r.route_code}
                canSubmit={isRequester} />
              {!isRequester ? <Link className={buttonVariants({ variant: "outline", className: "mt-3 w-full" })} href={`/requests/${id}`}>{td("backToDecision")}</Link> : null}
            </CardContent>
          </Card>
        </aside>
      </div>
    </EditorBusProvider>
  );
}
