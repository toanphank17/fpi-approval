"use client";
import { useState, useTransition } from "react";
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
import { useEditorBus } from "./editor-bus";

/** Submit from the edit page: flushes autosave first, then submits with the latest lock version. */
export function EditSubmit({ requestId, resubmit, errors, route, canSubmit }: { requestId: string; resubmit: boolean; errors: string[]; route: string | null; canSubmit: boolean }) {
  const t = useTranslations("form");
  const tc = useTranslations("common");
  const tv = useTranslations("validation");
  const tdc = useTranslations("docCategory");
  const tr = useTranslations("route");
  const errorText = useErrorText();
  const router = useRouter();
  const bus = useEditorBus();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="text-xs text-muted-foreground">{t("routePreview")}</p>
        <div className="mt-1 flex items-center gap-2">{route ? <RouteBadge route={route} long /> : <span className="text-sm">{tr("none")}</span>}</div>
        <p className="mt-1 text-xs text-muted-foreground">{t("routePreviewHint")}</p>
      </div>
      {errors.length ? (
        <Alert tone="warning" title={t("validationTitle")}>
          <ul className="list-inside list-disc text-xs">{validationList(errors.join(";"), tv, tdc).map((e, i) => <li key={i}>{e}</li>)}</ul>
        </Alert>
      ) : null}
      {canSubmit ? (
        <Button onClick={() => { setKey(crypto.randomUUID()); setError(null); setOpen(true); }}><Send />{resubmit ? t("resubmit") : t("submit")}</Button>
      ) : null}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={t("submitConfirmTitle")} description={t("submitConfirm")}>
          {error ? <Alert tone="error" className="mb-3">{error}</Alert> : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>{tc("cancel")}</Button>
            <Button disabled={pending} onClick={() => start(async () => {
              const lock = await bus.flushAll();
              if (lock === null) { setError(errorText({ code: "SAVE_FIRST" })); return; }
              const r = await submitRequestAction(requestId, lock, key);
              if (!r.ok) { setError(errorText(r.error)); router.refresh(); return; }
              toast.success(`${resubmit ? t("resubmit") : t("submit")} ✓`);
              setOpen(false);
              router.push(`/requests/${requestId}`);
            })}>{pending ? tc("saving") : tc("confirm")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
