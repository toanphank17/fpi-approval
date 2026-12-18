import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Copy, Pencil, Printer, AlertTriangle } from "lucide-react";
import { requireSession, hasPerm } from "@/server/session";
import { getRequestBundle } from "@/server/request-bundle";
import { getRefData, one, pick } from "@/server/queries";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, KeyValue } from "@/components/ui/misc";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dropdown, DropdownContent, DropdownItem, DropdownTrigger } from "@/components/ui/dropdown";
import { RouteBadge, StatusBadge, TypeBadge } from "@/components/requests/badges";
import { Money, DateText } from "@/components/money";
import { ApprovalTimeline } from "@/components/detail/timeline";
import { DecisionPanel } from "@/components/detail/decision-panel";
import { ComparisonTable } from "@/components/detail/comparison-table";
import { DocumentsPanel } from "@/components/detail/documents-panel";
import { CommentsPanel } from "@/components/detail/comments-panel";
import { RevisionsPanel } from "@/components/detail/revisions-panel";
import { HistoryPanel } from "@/components/detail/history-panel";
import { PaymentRecordsPanel, PostReviewPanel, PurchaseExecutionPanel } from "@/components/detail/execution-panels";
import { SubmitButton } from "@/components/detail/submit-button";
import { duplicateFormAction } from "@/server/actions/requests";
import { vndToEnglishWords, vndToVietnameseWords } from "@/lib/domain/vnd-words";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

export default async function RequestDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const session = await requireSession();
  const b = await getRequestBundle(id);
  if (!b) notFound();
  const locale = await getLocale();
  const t = await getTranslations("detail");
  const tc = await getTranslations("common");
  const tf = await getTranslations("form");
  const tq = await getTranslations("quotation");
  const tcl = await getTranslations("classification");
  const tpt = await getTranslations("paymentType");
  const tpm = await getTranslations("paymentMethod");
  const tdc = await getTranslations("docCategory");
  const tdoc = await getTranslations("documents");
  const ref = await getRefData();
  const r = b.req;
  const isPurchase = r.request_type === "purchase";
  const inst = b.activeInstance;
  const currentStage = inst?.current_stage_id ? b.stages.find((s) => s.id === inst.current_stage_id) : null;
  const pendingTask = inst ? b.tasks.find((x) => x.instance_id === inst.id && x.status === "pending") : undefined;
  const canAct = b.ctx?.party === "assignee" && !!b.ctx.task_id && pendingTask?.id === b.ctx.task_id;
  const isRequesterEditing = b.ctx?.party === "requester";
  const returnTargets = currentStage && inst ? b.stages.filter((s) => s.version_id === inst.workflow_version_id && s.is_enabled && s.seq < currentStage.seq)
    .sort((a, z) => z.seq - a.seq).map((s) => ({ id: s.id, name: pick(s, locale) })) : [];
  const executed = ["approved", "in_execution", "completed"].includes(r.status);
  const amountWords = locale === "vi" ? vndToVietnameseWords(r.total_amount) : vndToEnglishWords(r.total_amount);
  const selectedQ = isPurchase ? b.quotations.find((q) => q.id === b.purchase?.selected_quotation_id) : undefined;
  const people = Array.from(new Map(
    [{ id: r.requester_id, full_name: one(r.requester)?.full_name ?? "" }, ...b.comments.flatMap((c) => (c.author ? [c.author] : []))]
      .filter((p) => p.id !== session.userId).map((p) => [p.id, p]),
  ).values());
  const canComment = b.ctx !== null || hasPerm(session, "request.comment") || r.requester_id === session.userId;
  const pdfLinks = (isPurchase ? ["form", "comparison", "history", "package"] : ["form", "history", "package"]) as ("form" | "comparison" | "history" | "package")[];
  const pdfLabel = { form: t("pdfForm"), comparison: t("pdfComparison"), history: t("pdfHistory"), package: t("pdfPackage") };

  const decision = canAct && pendingTask && currentStage ? (
    <DecisionPanel taskId={pendingTask.id} revision={r.current_revision} requestNo={r.request_no} amount={r.total_amount}
      allowed={currentStage.allowed_actions} returnTargets={returnTargets} />
  ) : null;

  return (
    <div className={canAct ? "pb-24 lg:pb-0" : undefined}>
      {/* Header */}
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <TypeBadge type={r.request_type} />
            <span className="text-sm font-semibold text-primary">{r.request_no}</span>
            <StatusBadge status={r.status} />
            <RouteBadge route={r.route_code} long />
            <span className="text-xs text-muted-foreground">{t("revisionN", { n: r.current_revision })}</span>
          </div>
          <h1 className="mt-1 text-xl font-semibold tracking-tight">{r.title}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {one(r.requester)?.full_name} · {pick(one(r.company), locale)} · {pick(one(r.department), locale)} · <DateText value={r.created_at} />
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:justify-end">
          <div className="mr-2 text-right">
            <p className="text-xs text-muted-foreground">{t("amountTotal")} {isPurchase ? `(${t("vatIncluded")})` : ""}</p>
            <Money value={r.total_amount} className="text-xl font-semibold" />
          </div>
          {isRequesterEditing ? <Link className={buttonVariants({ size: "sm" })} href={`/requests/${r.id}/edit`}><Pencil />{t("edit")}</Link> : null}
          {b.ctx?.party === "assignee" && b.ctx.fields.length > 0 ? <Link className={buttonVariants({ size: "sm", variant: "outline" })} href={`/requests/${r.id}/edit`}><Pencil />{t("edit")}</Link> : null}
          <Dropdown>
            <DropdownTrigger asChild><Button size="sm" variant="outline"><Printer />{t("pdf")}</Button></DropdownTrigger>
            <DropdownContent>
              {pdfLinks.map((k) => <DropdownItem key={k} asChild><a href={`/api/requests/${r.id}/pdf?kind=${k}`} target="_blank" rel="noopener">{pdfLabel[k]}</a></DropdownItem>)}
            </DropdownContent>
          </Dropdown>
          {hasPerm(session, "request.create") ? (
            <form action={duplicateFormAction.bind(null, r.id)}><Button size="sm" variant="ghost" type="submit" title={t("duplicate")}><Copy /><span className="hidden sm:inline">{tc("copy")}</span></Button></form>
          ) : null}
        </div>
      </div>

      {r.status === "returned" && isRequesterEditing ? <Alert tone="warning" className="mb-3">{t("returnedNotice")}</Alert> : null}
      {r.status === "rejected" ? <Alert tone="error" className="mb-3">{t("rejectedNotice")}</Alert> : null}
      {b.flags.length ? (
        <Alert tone="warning" className="mb-3" title={t("flags")}>
          <ul className="list-inside list-disc">
            {b.flags.map((f, i) => <li key={i}>{t(`flag_${f.code}` as "flag_no_purchase_reference", { refs: (f.refs ?? []).join(", "), excess: f.excess ?? "" } as never)}</li>)}
          </ul>
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="order-2 min-w-0 lg:order-1">
          <Card>
            <CardContent>
              <Tabs defaultValue="overview">
                <TabsList>
                  <TabsTrigger value="overview">{t("overview")}</TabsTrigger>
                  <TabsTrigger value="details">{isPurchase ? t("details_purchase") : t("details_payment")}</TabsTrigger>
                  <TabsTrigger value="documents">{t("documents")} ({b.documents.filter((d) => !d.is_removed && d.versions.some((v) => v.status === "active")).length})</TabsTrigger>
                  <TabsTrigger value="history">{t("history")}</TabsTrigger>
                  <TabsTrigger value="comments">{t("comments")} ({b.comments.length})</TabsTrigger>
                  <TabsTrigger value="revisions">{t("revisions")}</TabsTrigger>
                </TabsList>

                <TabsContent value="overview">
                  <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                    <KeyValue label={tf("requestNo")}>{r.request_no}</KeyValue>
                    <KeyValue label={tf("requestDate")}><DateText value={r.request_date} /></KeyValue>
                    <KeyValue label={tf("classification")}>{tcl(r.classification as "other")}</KeyValue>
                    <KeyValue label={t("currentStage")}>{currentStage && ["in_review", "pending_approval"].includes(r.status) ? pick(currentStage, locale) : "—"}</KeyValue>
                    <KeyValue label={t("submittedAt")}><DateText value={r.submitted_at} time /></KeyValue>
                    <KeyValue label={t("approvedAt")}><DateText value={r.approved_at} time /></KeyValue>
                    {isPurchase ? <>
                      <KeyValue label={tf("requiredDate")}><DateText value={b.purchase?.required_delivery_date as string} /></KeyValue>
                      <KeyValue label={tf("deliveryLocation")}>{b.purchase?.delivery_location as string}</KeyValue>
                      <KeyValue label={t("selectedSupplier")}>{selectedQ?.supplier?.name ?? "—"}</KeyValue>
                      <KeyValue label={tf("purpose")} className="col-span-2 sm:col-span-3">{b.purchase?.purpose as string}</KeyValue>
                      {b.purchase?.selection_reason ? <KeyValue label={tq("selectionReason")} className="col-span-2 sm:col-span-3">{b.purchase.selection_reason as string}</KeyValue> : null}
                    </> : <>
                      <KeyValue label={tf("paymentType")}>{tpt((b.payment?.payment_type as "regular") ?? "regular")}</KeyValue>
                      <KeyValue label={tf("dueDate")}><DateText value={b.payment?.payment_due_date as string} /></KeyValue>
                      <KeyValue label={tf("invoiceNo")}>{b.payment?.invoice_no as string}</KeyValue>
                      <KeyValue label={tf("beneficiary")}>{b.payment?.beneficiary_name as string}</KeyValue>
                      <KeyValue label={tf("paymentMethod")}>{tpm((b.payment?.payment_method as "cash") ?? "bank_transfer")}</KeyValue>
                      <KeyValue label={tf("bankAccount")}>{[b.payment?.bank_account_no, b.payment?.bank_name].filter(Boolean).join(" · ")}</KeyValue>
                      <KeyValue label={tf("paymentPurpose")} className="col-span-2 sm:col-span-3">{b.payment?.payment_purpose as string}</KeyValue>
                    </>}
                    <KeyValue label={tf("amountWords")} className="col-span-2 sm:col-span-3"><span className="italic">{amountWords}</span></KeyValue>
                  </dl>

                  {!isPurchase ? (
                    <div className="mt-5">
                      <h3 className="mb-2 text-sm font-semibold">{tf("linkSummary")}</h3>
                      {b.linkSummary ? (
                        <dl className="grid grid-cols-2 gap-3 rounded-md bg-subtle p-3 sm:grid-cols-5">
                          <KeyValue label={tf("relatedPurchase")}><Link className="text-primary hover:underline" href={`/requests/${b.payment?.related_purchase_request_id}`}>{(one(b.payment?.related as never) as { request_no: string } | null)?.request_no ?? "→"}</Link></KeyValue>
                          <KeyValue label={tf("approvedAmount")}><Money value={b.linkSummary.approved_amount} /></KeyValue>
                          <KeyValue label={tf("paidTotal")}><Money value={b.linkSummary.paid_total} /></KeyValue>
                          <KeyValue label={tf("pendingTotal")}><Money value={b.linkSummary.pending_total} /></KeyValue>
                          <KeyValue label={tf("remaining")}><Money value={(BigInt(b.linkSummary.approved_amount) - BigInt(b.linkSummary.paid_total) - BigInt(b.linkSummary.pending_total) - BigInt(r.total_amount)).toString()} /></KeyValue>
                        </dl>
                      ) : <p className="text-sm text-muted-foreground">{tf("noLinkedPurchase")}</p>}
                    </div>
                  ) : null}

                  <div className="mt-5">
                    <h3 className="mb-2 text-sm font-semibold">{tdoc("checklist")}</h3>
                    <ul className="grid gap-1 sm:grid-cols-2">
                      {b.checklist.filter((c) => c.applies).map((c) => (
                        <li key={c.category + c.stage_key} className="flex items-center gap-2 text-sm">
                          <span className={c.present ? "text-green-600" : c.is_required ? "text-red-600" : "text-muted-foreground"} aria-hidden>{c.present ? "✓" : c.is_required ? "✗" : "○"}</span>
                          {tdc(c.category as "other")}
                          <span className="text-xs text-muted-foreground">({c.is_required ? tdoc("requiredLabel") : tdoc("recommended")} · {c.present ? tdoc("present") : tdoc("missing")})</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {executed ? (
                    <div className="mt-5 flex flex-col gap-4">
                      <div>
                        <h3 className="mb-2 text-sm font-semibold">{t("execution")}</h3>
                        {isPurchase ? (
                          <PurchaseExecutionPanel requestId={r.id} po={(b.purchase?.po_reference as string) ?? null} recordedAt={(b.purchase?.execution_recorded_at as string) ?? null}
                            canRecord={r.status === "approved" && (r.requester_id === session.userId || hasPerm(session, "purchase.record_execution"))} />
                        ) : (
                          <PaymentRecordsPanel requestId={r.id} records={b.paymentRecords} approvedAmount={r.total_amount} currentUserId={session.userId}
                            canRecord={hasPerm(session, "payment.record") && ["approved", "in_execution"].includes(r.status)}
                            canConfirm={hasPerm(session, "payment.confirm")}
                            evidenceDocs={b.documents.filter((d) => d.category === "bank_transfer_evidence" && !d.is_removed).map((d) => ({ id: d.id, title: d.versions[0]?.original_filename ?? d.title }))} />
                        )}
                      </div>
                      {b.postReviews.length ? (
                        <div>
                          <h3 className="mb-2 text-sm font-semibold">{t("postReview")}</h3>
                          <PostReviewPanel requestId={r.id} review={b.postReviews[0]} canComplete={hasPerm(session, "post_review.perform")} />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </TabsContent>

                <TabsContent value="details">
                  {isPurchase ? (
                    <div className="flex flex-col gap-5">
                      <Table>
                        <THead><TR><TH>#</TH><TH>{tf("itemCode")}</TH><TH>{tf("itemName")}</TH><TH>{tf("specification")}</TH><TH>{tf("unit")}</TH><TH className="text-right">{tf("quantity")}</TH><TH className="text-right">{tf("unitPrice")}</TH><TH className="text-right">{tf("subtotal")}</TH></TR></THead>
                        <TBody>
                          {b.items.map((i) => (
                            <TR key={i.id}><TD>{i.line_no}</TD><TD>{i.item_code}</TD><TD className="font-medium">{i.item_name}</TD><TD className="text-muted-foreground">{i.specification}</TD><TD>{i.unit}</TD>
                              <TD className="text-right tabular">{Number(i.quantity).toLocaleString()}</TD><TD className="text-right"><Money value={i.unit_price} unit={false} /></TD><TD className="text-right"><Money value={i.subtotal} unit={false} /></TD></TR>
                          ))}
                        </TBody>
                      </Table>
                      <div>
                        <h3 className="mb-2 text-sm font-semibold">{tq("title")}</h3>
                        {b.purchase?.quotation_exception ? <Alert tone="warning" className="mb-2" title={tq("exception")}>{b.purchase.quotation_exception_reason as string}</Alert> : null}
                        <ComparisonTable items={b.items} quotations={b.quotations} selectedId={(b.purchase?.selected_quotation_id as string) ?? null} />
                        {b.purchase?.quotation_confirmed_at ? <p className="mt-2 text-xs text-muted-foreground">✓ {tq("confirmedBy", { time: new Date(b.purchase.quotation_confirmed_at as string).toLocaleString(locale === "vi" ? "vi-VN" : "en-GB", { timeZone: "Asia/Ho_Chi_Minh" }) })}</p> : null}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-4">
                      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                        <KeyValue label={tf("poReference")}>{b.payment?.po_reference as string}</KeyValue>
                        <KeyValue label={tf("grnReference")}>{b.payment?.grn_reference as string}</KeyValue>
                        <KeyValue label={tf("invoiceDate")}><DateText value={b.payment?.invoice_date as string} /></KeyValue>
                        <KeyValue label={tf("supplier")}>{(one(b.payment?.supplier as never) as { name: string } | null)?.name}</KeyValue>
                        {b.payment?.accounting_note ? <KeyValue label={tf("accountingNote")}>{b.payment.accounting_note as string}</KeyValue> : null}
                      </dl>
                      <Table>
                        <THead><TR><TH>#</TH><TH>{tf("description")}</TH><TH className="text-right">{tc("amount")}</TH><TH>{tc("notes")}</TH></TR></THead>
                        <TBody>
                          {b.paymentItems.map((i) => <TR key={i.id}><TD>{i.line_no}</TD><TD>{i.description}</TD><TD className="text-right"><Money value={i.amount} /></TD><TD className="text-muted-foreground">{i.notes}</TD></TR>)}
                          <TR className="font-semibold"><TD /><TD>{tc("total")}</TD><TD className="text-right"><Money value={r.total_amount} /></TD><TD /></TR>
                        </TBody>
                      </Table>
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="documents">
                  {!b.ctx?.can_upload && ["in_review", "pending_approval"].includes(r.status) ? <Alert tone="info" className="mb-3">{t("lockedNotice")}</Alert> : null}
                  <DocumentsPanel requestId={r.id} documents={b.documents} categories={ref.categories} canUpload={!!b.ctx?.can_upload || (!isPurchase && hasPerm(session, "payment.record") && ["approved", "in_execution"].includes(r.status))}
                    canReplace={!!b.ctx?.can_replace} onlyCategories={!b.ctx?.can_upload && !isPurchase ? ["bank_transfer_evidence"] : undefined} />
                </TabsContent>
                <TabsContent value="history"><HistoryPanel b={b} /></TabsContent>
                <TabsContent value="comments"><CommentsPanel requestId={r.id} comments={b.comments} canComment={canComment} people={people} /></TabsContent>
                <TabsContent value="revisions"><RevisionsPanel revisions={b.revisions} /></TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </div>

        <aside className="order-1 flex flex-col gap-4 lg:order-2">
          {decision ? <Card className="border-accent"><CardContent>{decision}</CardContent></Card> : null}
          {isRequesterEditing ? (
            <Card><CardContent className="flex flex-col gap-2">
              {b.submission?.errors?.length ? (
                <Alert tone="warning" title={tf("validationTitle")}><SubmitButton.Errors errors={b.submission.errors} /></Alert>
              ) : null}
              <SubmitButton requestId={r.id} lockVersion={r.lock_version} resubmit={r.status === "returned"} disabled={!!b.submission?.errors?.length} routePreview={b.submission?.route ?? null} />
            </CardContent></Card>
          ) : null}
          <Card>
            <CardHeader><CardTitle>{t("timeline")}</CardTitle>{inst ? <span className="text-xs text-muted-foreground">{inst.version?.template?.code} · v{inst.version?.version_no}</span> : null}</CardHeader>
            <CardContent>
              {!canAct && pendingTask && currentStage ? (
                <p className="mb-3 flex items-center gap-1 rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
                  <AlertTriangle className="size-3.5" />{t("waitingFor", { who: pick(currentStage.role, locale) })}
                </p>
              ) : null}
              <ApprovalTimeline b={b} />
            </CardContent>
          </Card>
        </aside>
      </div>
      {canAct && pendingTask && currentStage ? (
        <DecisionPanel sticky taskId={pendingTask.id} revision={r.current_revision} requestNo={r.request_no} amount={r.total_amount}
          allowed={currentStage.allowed_actions} returnTargets={returnTargets} />
      ) : null}
    </div>
  );
}
