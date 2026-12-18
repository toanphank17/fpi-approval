"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { signUp } from "@/server/actions/auth";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";

type ErrKey = "passwordRule" | "passwordMismatch" | "nameRequired" | "invalidEmail" | "rateLimited" | "signupFailed";

export function SignUpForm() {
  const t = useTranslations("auth");
  const [state, action, pending] = useActionState(signUp, undefined);
  if (state?.ok) return <Alert tone="success" className="mt-6">{t("signUpSent")}</Alert>;
  return (
    <form action={action} className="mt-6 flex flex-col gap-4">
      <Field label={t("fullName")} htmlFor="full_name">
        <Input id="full_name" name="full_name" autoComplete="name" required minLength={2} maxLength={120} />
      </Field>
      <Field label={t("email")} htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </Field>
      <Field label={t("password")} htmlFor="password" hint={t("passwordRule")}>
        <Input id="password" name="password" type="password" autoComplete="new-password" minLength={10} required />
      </Field>
      <Field label={t("passwordConfirm")} htmlFor="password_confirm">
        <Input id="password_confirm" name="password_confirm" type="password" autoComplete="new-password" minLength={10} required />
      </Field>
      {state?.error ? <Alert tone="error">{t(state.error as ErrKey)}</Alert> : null}
      <Button type="submit" disabled={pending}>{pending ? t("signingUp") : t("signUp")}</Button>
      <p className="text-xs text-muted-foreground">{t("signUpNote")}</p>
    </form>
  );
}
