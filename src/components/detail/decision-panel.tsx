"use client";
import { useMemo, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import { Check, CornerUpLeft, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, NativeSelect, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import { decideAction } from "@/server/actions/requests";
import { formatVnd } from "@/lib/domain/money";
import { useErrorText } from "@/components/use-error-text";
import { useRouter } from "next/navigation";

type Action = "approve" | "confirm_review" | "return" | "reject";

export function DecisionPanel({ taskId, revision, requestNo, amount, allowed, returnTargets, sticky = false }: {
  taskId: string; revision: number; requestNo: string; amount: string; allowed: string[];
  returnTargets: { id: string; name: string }[]; sticky?: boolean;
}) {
  const t = useTranslations("decision");
  const td = useTranslations("detail");
  const tc = useTranslations("common");
  const locale = useLocale() as "vi" | "en";
  const errorText = useErrorText();
  const router = useRouter();
  const [open, setOpen] = useState<Action | null>(null);
  const [comment, setComment] = useState("");
  const [returnTo, setReturnTo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // one idempotency key per dialog opening: double clicks or retries cannot double-approve
  const key = useMemo(() => (open ? crypto.randomUUID() : ""), [open]);
  const positive: Action | null = allowed.includes("approve") ? "approve" : allowed.includes("confirm_review") ? "confirm_review" : null;
  const needsReason = open === "return" || open === "reject";

  const submit = () => {
    if (!open) return;
    if (needsReason && comment.trim().length < 3) { setError(t("reasonRequired")); return; }
    setError(null);
    start(async () => {
      const r = await decideAction({ taskId, action: open, revision, comment: comment.trim() || undefined, key, returnTo: returnTo || undefined });
      if (!r.ok) { setError(errorText(r.error)); return; }
      toast.success(t("done"));
      setOpen(null); setComment("");
      router.refresh();
    });
  };

  return (
    <div data-testid={sticky ? "decision-bar" : "decision-panel"} className={sticky ? "fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card p-3 shadow-[0_-4px_12px_rgba(0,0,0,0.06)] lg:hidden" : "flex flex-col gap-2"}>
      {!sticky ? <p className="text-sm font-semibold text-primary">{td("yourTurn")}</p> : null}
      <div className={sticky ? "grid grid-cols-3 gap-2" : "grid gap-2"}>
        {positive ? <Button onClick={() => setOpen(positive)} size={sticky ? "lg" : "default"}><Check />{t(positive)}</Button> : null}
        {allowed.includes("return") ? <Button variant="warning" onClick={() => setOpen("return")} size={sticky ? "lg" : "default"}><CornerUpLeft />{t("return")}</Button> : null}
        {allowed.includes("reject") ? <Button variant="destructive" onClick={() => setOpen("reject")} size={sticky ? "lg" : "default"}><X />{t("reject")}</Button> : null}
      </div>
      <Dialog open={open !== null} onOpenChange={(o) => { if (!o) { setOpen(null); setError(null); } }}>
        {open ? (
          <DialogContent title={t(`confirmTitle_${open}`)} description={t("confirmBody", { action: t(open).toLowerCase(), no: requestNo, rev: revision, amount: formatVnd(amount, locale) })}>
            <div className="grid gap-3">
              {open === "reject" ? <Alert tone="warning">{t("rejectWarning")}</Alert> : null}
              {open === "return" && returnTargets.length > 0 ? (
                <Field label={t("returnTo")} htmlFor="returnTo">
                  <NativeSelect id="returnTo" value={returnTo} onChange={(e) => setReturnTo(e.target.value)}>
                    <option value="">{t("returnDefault")}</option>
                    {returnTargets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </NativeSelect>
                </Field>
              ) : null}
              <Field label={needsReason ? t("reasonRequired") : t("commentOptional")} htmlFor="comment">
                <Textarea id="comment" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={4000} required={needsReason} autoFocus />
              </Field>
              {error ? <Alert tone="error">{error}</Alert> : null}
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setOpen(null)}>{tc("cancel")}</Button>
                <Button variant={open === "reject" ? "destructive" : open === "return" ? "warning" : "default"} onClick={submit} disabled={pending}>
                  {pending ? tc("saving") : t("submitDecision")}
                </Button>
              </div>
            </div>
          </DialogContent>
        ) : null}
      </Dialog>
    </div>
  );
}
