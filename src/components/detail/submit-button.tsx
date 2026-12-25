"use client";
import { useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/misc";
import { RouteBadge } from "@/components/requests/badges";
import { submitRequestAction } from "@/server/actions/requests";
import { useErrorText, validationList } from "@/components/use-error-text";

export function SubmitButton({ requestId, lockVersion, resubmit, disabled, routePreview }: {
  requestId: string; lockVersion: number; resubmit: boolean; disabled: boolean; routePreview: string | null;
}) {
  const t = useTranslations("form");
  const tc = useTranslations("common");
  const errorText = useErrorText();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const key = useMemo(() => (open ? crypto.randomUUID() : ""), [open]);
  return (
    <>
      {routePreview ? <p className="flex items-center gap-2 text-xs text-muted-foreground">{t("routePreview")}: <RouteBadge route={routePreview} /></p> : null}
      <Button onClick={() => setOpen(true)} disabled={disabled}><Send />{resubmit ? t("resubmit") : t("submit")}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={t("submitConfirmTitle")} description={t("submitConfirm")}>
          {error ? <Alert tone="error" className="mb-3">{error}</Alert> : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>{tc("cancel")}</Button>
            <Button disabled={pending} onClick={() => start(async () => {
              const r = await submitRequestAction(requestId, lockVersion, key);
              if (!r.ok) { setError(errorText(r.error)); return; }
              toast.success(`${t("submit")} ✓ ${r.data.route ? "→ " + r.data.route : ""}`);
              setOpen(false);
              router.push(`/requests/${requestId}`);
              router.refresh();
            })}>{pending ? tc("saving") : tc("confirm")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

SubmitButton.Errors = function Errors({ errors }: { errors: string[] }) {
  const tv = useTranslations("validation");
  const tdc = useTranslations("docCategory");
  return <ul className="list-inside list-disc text-xs">{validationList(errors.join(";"), tv, tdc).map((e, i) => <li key={i}>{e}</li>)}</ul>;
};
