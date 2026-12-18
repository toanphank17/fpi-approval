"use client";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";
import type { ActionResult } from "@/lib/errors";
import { useErrorText } from "@/components/use-error-text";

export type FieldDef = {
  name: string; label: string; type?: "text" | "email" | "password" | "number" | "textarea" | "select" | "checkbox" | "multiselect";
  options?: { value: string; label: string }[]; required?: boolean; wide?: boolean; hint?: string;
};

/** Generic create/edit dialog for admin entities. `fixed` values are merged into the payload unchanged. */
export function EntityDialog({ title, fields, initial, fixed, action, mode = "create", triggerLabel, note }: {
  title: string; fields: FieldDef[]; initial?: Record<string, unknown>; fixed?: Record<string, unknown>;
  action: (v: never) => Promise<ActionResult<unknown>>; mode?: "create" | "edit"; triggerLabel?: string; note?: string;
}) {
  const tc = useTranslations("common");
  const errorText = useErrorText();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const init = () => Object.fromEntries(fields.map((f) => [f.name, initial?.[f.name] ?? (f.type === "checkbox" ? true : f.type === "multiselect" ? [] : "")]));
  const [v, setV] = useState<Record<string, unknown>>(init);
  const missing = fields.some((f) => f.required && (v[f.name] === "" || v[f.name] === null || v[f.name] === undefined));
  return (
    <>
      {mode === "edit"
        ? <Button size="sm" variant="ghost" onClick={() => { setV(init()); setOpen(true); }} aria-label={title}><Pencil />{triggerLabel}</Button>
        : <Button size="sm" onClick={() => { setV(init()); setOpen(true); }}><Plus />{triggerLabel ?? title}</Button>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={title} className="max-w-2xl">
          {note ? <Alert tone="info" className="mb-3">{note}</Alert> : null}
          {error ? <Alert tone="error" className="mb-3">{error}</Alert> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map((f) => {
              const id = `ed-${f.name}`;
              if (f.type === "checkbox") return (
                <label key={f.name} className="flex items-center gap-2 text-sm sm:col-span-2">
                  <input type="checkbox" checked={!!v[f.name]} onChange={(e) => setV({ ...v, [f.name]: e.target.checked })} />{f.label}
                </label>
              );
              if (f.type === "multiselect") {
                const cur = (v[f.name] as string[]) ?? [];
                return (
                  <fieldset key={f.name} className="sm:col-span-2">
                    <legend className="mb-1 text-sm font-medium">{f.label}</legend>
                    <div className="flex flex-wrap gap-3">
                      {f.options?.map((o) => (
                        <label key={o.value} className="flex items-center gap-1.5 text-sm">
                          <input type="checkbox" checked={cur.includes(o.value)} onChange={(e) => setV({ ...v, [f.name]: e.target.checked ? [...cur, o.value] : cur.filter((x) => x !== o.value) })} />{o.label}
                        </label>
                      ))}
                    </div>
                    {f.hint ? <p className="mt-1 text-xs text-muted-foreground">{f.hint}</p> : null}
                  </fieldset>
                );
              }
              return (
                <Field key={f.name} label={f.label + (f.required ? " *" : "")} htmlFor={id} className={f.wide || f.type === "textarea" ? "sm:col-span-2" : undefined} hint={f.hint}>
                  {f.type === "select" ? (
                    <NativeSelect id={id} value={String(v[f.name] ?? "")} onChange={(e) => setV({ ...v, [f.name]: e.target.value })}>
                      {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </NativeSelect>
                  ) : f.type === "textarea" ? (
                    <Textarea id={id} value={String(v[f.name] ?? "")} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} />
                  ) : (
                    <Input id={id} type={f.type ?? "text"} autoComplete={f.type === "password" ? "new-password" : undefined} value={String(v[f.name] ?? "")} onChange={(e) => setV({ ...v, [f.name]: e.target.value })} />
                  )}
                </Field>
              );
            })}
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>{tc("cancel")}</Button>
            <Button disabled={pending || missing} onClick={() => start(async () => {
              setError(null);
              const r = await action({ ...v, ...fixed } as never);
              if (!r.ok) { setError(errorText(r.error)); return; }
              toast.success(tc("saved")); setOpen(false); router.refresh();
            })}>{pending ? tc("saving") : tc("save")}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** One-click admin action with confirmation via window-free inline confirm. */
export function ActionButton({ label, action, args, variant = "outline", confirmText }: {
  label: string; action: (...a: never[]) => Promise<ActionResult<unknown>>; args: unknown[]; variant?: "outline" | "default" | "destructive" | "ghost"; confirmText?: string;
}) {
  const tc = useTranslations("common");
  const errorText = useErrorText();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const run = () => start(async () => {
    const r = await (action as (...a: unknown[]) => Promise<ActionResult<unknown>>)(...args);
    setConfirming(false);
    if (!r.ok) { toast.error(errorText(r.error)); return; }
    toast.success(tc("saved")); router.refresh();
  });
  if (confirmText && confirming) return (
    <span className="inline-flex items-center gap-1 text-xs">
      {confirmText}
      <Button size="sm" variant={variant === "destructive" ? "destructive" : "default"} disabled={pending} onClick={run}>{tc("confirm")}</Button>
      <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>{tc("cancel")}</Button>
    </span>
  );
  return <Button size="sm" variant={variant} disabled={pending} onClick={() => (confirmText ? setConfirming(true) : run())}>{label}</Button>;
}
