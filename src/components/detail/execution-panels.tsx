"use client";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Money, DateText } from "@/components/money";
import { completePostReviewAction, confirmPaymentAction, recordExecutionAction, recordPaymentAction, voidPaymentAction } from "@/server/actions/requests";
import { useErrorText } from "@/components/use-error-text";
import type { PaymentRecord } from "@/server/request-bundle";

export function PurchaseExecutionPanel({ requestId, po, recordedAt, canRecord }: { requestId: string; po: string | null; recordedAt: string | null; canRecord: boolean }) {
  const t = useTranslations("detail");
  const errorText = useErrorText();
  const router = useRouter();
  const [value, setValue] = useState("");
  const [pending, start] = useTransition();
  if (recordedAt) return <p className="text-sm">{t("executionRecorded", { po: po ?? "" })} · <DateText value={recordedAt} time /></p>;
  if (!canRecord) return null;
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
      e.preventDefault();
      start(async () => {
        const r = await recordExecutionAction(requestId, value, crypto.randomUUID());
        if (!r.ok) toast.error(errorText(r.error)); else router.refresh();
      });
    }}>
      <Field label={t("poNumber")} htmlFor="po"><Input id="po" value={value} onChange={(e) => setValue(e.target.value)} required minLength={2} maxLength={100} /></Field>
      <Button type="submit" disabled={pending}>{t("recordExecution")}</Button>
    </form>
  );
}

export function PaymentRecordsPanel({ requestId, records, approvedAmount, canRecord, canConfirm, currentUserId, evidenceDocs }: {
  requestId: string; records: PaymentRecord[]; approvedAmount: string; canRecord: boolean; canConfirm: boolean; currentUserId: string;
  evidenceDocs: { id: string; title: string }[];
}) {
  const t = useTranslations("payments");
  const tpm = useTranslations("paymentMethod");
  const errorText = useErrorText();
  const router = useRouter();
  const [pending, start] = useTransition();
  const paid = records.filter((r) => r.status !== "voided").reduce((s, r) => s + BigInt(r.amount), BigInt(0));
  const remaining = BigInt(approvedAmount) - paid;
  const [form, setForm] = useState({ amount: remaining > BigInt(0) ? remaining.toString() : "", paidAt: new Date().toISOString().slice(0, 10), method: "bank_transfer", bankRef: "", evidence: "", note: "" });
  return (
    <div className="flex flex-col gap-3">
      {records.length === 0 ? <p className="text-sm text-muted-foreground">{t("empty")}</p> : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {records.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
              <div className="flex-1 text-sm">
                <p><Money value={r.amount} className="font-semibold" /> · {tpm(r.method as "cash")} · <DateText value={r.paid_at} /> {r.bank_reference ? `· ${r.bank_reference}` : ""}</p>
                <p className="text-xs text-muted-foreground">{t("recordedBy")}: {r.recorder?.full_name}{r.confirmer ? ` · ${t("confirmedBy")}: ${r.confirmer.full_name}` : ""}</p>
              </div>
              <Badge tone={r.status === "confirmed" ? "green" : r.status === "voided" ? "slate" : "amber"}>{t(`status_${r.status}` as "status_recorded")}</Badge>
              {r.status === "recorded" && canConfirm && r.recorded_by !== currentUserId ? (
                <Button size="sm" disabled={pending} onClick={() => start(async () => {
                  const x = await confirmPaymentAction(r.id, requestId);
                  if (!x.ok) toast.error(errorText(x.error)); else router.refresh();
                })}>{t("confirm")}</Button>
              ) : null}
              {r.status === "recorded" && (r.recorded_by === currentUserId || canConfirm) ? (
                <Button size="sm" variant="ghost" disabled={pending} onClick={() => {
                  const reason = window.prompt(t("voidReason"));
                  if (!reason) return;
                  start(async () => { const x = await voidPaymentAction(r.id, requestId, reason); if (!x.ok) toast.error(errorText(x.error)); else router.refresh(); });
                }}>{t("void")}</Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canConfirm ? <p className="text-xs text-muted-foreground">{t("makerChecker")}</p> : null}
      {canRecord && remaining > BigInt(0) ? (
        <form className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-3" onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await recordPaymentAction({ requestId, ...form, method: form.method as "bank_transfer" });
            if (!r.ok) toast.error(errorText(r.error)); else router.refresh();
          });
        }}>
          <Field label={t("amount")} htmlFor="pa"><Input id="pa" inputMode="numeric" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/\D/g, "") })} required /></Field>
          <Field label={t("paidAt")} htmlFor="pd"><Input id="pd" type="date" value={form.paidAt} onChange={(e) => setForm({ ...form, paidAt: e.target.value })} required /></Field>
          <Field label={t("method")} htmlFor="pm"><NativeSelect id="pm" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
            <option value="bank_transfer">{tpm("bank_transfer")}</option><option value="cash">{tpm("cash")}</option></NativeSelect></Field>
          <Field label={t("bankRef")} htmlFor="pr"><Input id="pr" value={form.bankRef} onChange={(e) => setForm({ ...form, bankRef: e.target.value })} /></Field>
          <Field label={t("evidence")} htmlFor="pe" hint={t("evidenceHint")}><NativeSelect id="pe" value={form.evidence} onChange={(e) => setForm({ ...form, evidence: e.target.value })}>
            <option value="">{t("selectEvidence")}</option>{evidenceDocs.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</NativeSelect></Field>
          <Field label={t("note")} htmlFor="pn"><Input id="pn" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
          <div className="sm:col-span-3"><Button type="submit" disabled={pending}>{t("record")}</Button></div>
        </form>
      ) : null}
    </div>
  );
}

export function PostReviewPanel({ requestId, review, canComplete }: {
  requestId: string; canComplete: boolean;
  review: { id: string; status: string; result_note: string | null; reviewed_at: string | null; reviewer: { full_name: string } | null } | undefined;
}) {
  const t = useTranslations("postReview");
  const errorText = useErrorText();
  const router = useRouter();
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  if (!review) return null;
  if (review.status !== "pending") {
    return <p className="text-sm"><Badge tone={review.status === "ok" ? "teal" : "red"}>{t(review.status as "ok")}</Badge> {review.reviewer?.full_name} · <DateText value={review.reviewed_at} time />{review.result_note ? ` — ${review.result_note}` : ""}</p>;
  }
  if (!canComplete) return <p className="text-sm"><Badge tone="amber">{t("pending")}</Badge></p>;
  const done = (result: "ok" | "exception") => start(async () => {
    const r = await completePostReviewAction(review.id, requestId, result, note);
    if (!r.ok) toast.error(errorText(r.error)); else router.refresh();
  });
  return (
    <div className="flex flex-col gap-2">
      <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("note")} aria-label={t("note")} />
      <div className="flex gap-2">
        <Button disabled={pending} onClick={() => done("ok")}>{t("ok")}</Button>
        <Button variant="destructive" disabled={pending} onClick={() => done("exception")}>{t("exception")}</Button>
      </div>
    </div>
  );
}
