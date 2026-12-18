"use client";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/misc";
import { deleteRequestAction } from "@/server/actions/requests";
import { useErrorText } from "@/components/use-error-text";

/** Deletes a request after confirmation. `askReason`: Super Admin deleting a request that is no longer a draft. */
export function DeleteRequestButton({ requestId, requestNo, askReason = false, redirectTo, compact = false }: {
  requestId: string; requestNo: string; askReason?: boolean; redirectTo?: string; compact?: boolean;
}) {
  const t = useTranslations("form");
  const tc = useTranslations("common");
  const errorText = useErrorText();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <Button variant="outline" size={compact ? "sm" : "default"} className="text-destructive hover:text-destructive" onClick={() => { setError(null); setOpen(true); }}>
        <Trash2 />{compact ? null : t("deleteRequest")}
        {compact ? <span className="sr-only">{t("deleteRequest")} {requestNo}</span> : null}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={t("deleteConfirmTitle", { no: requestNo })} description={t("deleteConfirm")}>
          {error ? <Alert tone="error" className="mb-3">{error}</Alert> : null}
          {askReason ? (
            <label className="mb-3 block text-sm">
              {t("deleteReason")}
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500}
                className="mt-1 block w-full rounded-md border border-input px-2 py-1 text-sm" />
            </label>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>{tc("cancel")}</Button>
            <Button variant="destructive" disabled={pending || (askReason && reason.trim().length < 3)} onClick={() => start(async () => {
              const r = await deleteRequestAction(requestId, reason);
              if (!r.ok) { setError(errorText(r.error)); return; }
              toast.success(t("deleted", { no: r.data }));
              setOpen(false);
              if (redirectTo) router.push(redirectTo);
              router.refresh();
            })}>{pending ? tc("saving") : tc("delete")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
