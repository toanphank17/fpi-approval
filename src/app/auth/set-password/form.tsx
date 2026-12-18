"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { setPassword } from "@/server/actions/auth";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";

export function SetPasswordForm() {
  const t = useTranslations("auth");
  const [state, action, pending] = useActionState(setPassword, undefined);
  return (
    <form action={action} className="mt-6 flex flex-col gap-4">
      <Field label={t("newPassword")} htmlFor="password" hint={t("passwordRule")}>
        <Input id="password" name="password" type="password" minLength={10} autoComplete="new-password" required />
      </Field>
      {state?.error ? <Alert tone="error">{t("passwordRule")}</Alert> : null}
      <Button type="submit" disabled={pending}>{t("setPassword")}</Button>
    </form>
  );
}
