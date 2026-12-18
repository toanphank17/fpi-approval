"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { requestPasswordReset } from "@/server/actions/auth";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";

export function ForgotPasswordForm() {
  const t = useTranslations("auth");
  const [state, action, pending] = useActionState(requestPasswordReset, undefined);
  if (state?.ok) return <Alert tone="success" className="mt-6">{t("resetSent")}</Alert>;
  return (
    <form action={action} className="mt-6 flex flex-col gap-4">
      <Field label={t("email")} htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </Field>
      {state?.error ? <Alert tone="error">{t(state.error as "invalidEmail" | "rateLimited")}</Alert> : null}
      <Button type="submit" disabled={pending}>{t("sendResetLink")}</Button>
    </form>
  );
}
