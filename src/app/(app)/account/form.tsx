"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { changePassword } from "@/server/actions/auth";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";

export function ChangePasswordForm() {
  const t = useTranslations("auth");
  const [state, action, pending] = useActionState(changePassword, undefined);
  return (
    <form action={action} className="mt-4 flex flex-col gap-4">
      <Field label={t("currentPassword")} htmlFor="current_password">
        <Input id="current_password" name="current_password" type="password" autoComplete="current-password" required />
      </Field>
      <Field label={t("newPassword")} htmlFor="password" hint={t("passwordRule")}>
        <Input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required />
      </Field>
      <Field label={t("passwordConfirm")} htmlFor="password_confirm">
        <Input id="password_confirm" name="password_confirm" type="password" autoComplete="new-password" minLength={10} required />
      </Field>
      {state?.error ? <Alert tone="error">{t(state.error as "passwordRule" | "passwordMismatch" | "currentInvalid" | "failed")}</Alert> : null}
      {state?.ok ? <Alert tone="success">{t("passwordChanged")}</Alert> : null}
      <Button type="submit" disabled={pending}>{t("changePassword")}</Button>
    </form>
  );
}
