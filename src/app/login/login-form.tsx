"use client";
import { useActionState, useRef } from "react";
import { useTranslations } from "next-intl";
import { signIn } from "@/server/actions/auth";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Alert } from "@/components/ui/misc";

export function LoginForm({ next, demoAccounts }: { next?: string; demoAccounts: { email: string; label: string }[] }) {
  const t = useTranslations("auth");
  const [state, action, pending] = useActionState(signIn, undefined);
  const emailRef = useRef<HTMLInputElement>(null);
  const pwRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <>
      <form ref={formRef} action={action} className="mt-6 flex flex-col gap-4">
        <input type="hidden" name="next" value={next ?? ""} />
        <Field label={t("email")} htmlFor="email">
          <Input ref={emailRef} id="email" name="email" type="email" autoComplete="username" required />
        </Field>
        <Field label={t("password")} htmlFor="password">
          <Input ref={pwRef} id="password" name="password" type="password" autoComplete="current-password" required />
        </Field>
        {state?.error ? <Alert tone="error">{t(state.error as "invalid" | "rateLimited" | "disabled")}</Alert> : null}
        <Button type="submit" disabled={pending}>{pending ? t("signingIn") : t("signIn")}</Button>
      </form>
      {demoAccounts.length > 0 ? (
        <div className="mt-8 rounded-lg border border-dashed border-amber-300 bg-amber-50 p-3">
          <p className="text-xs font-semibold text-amber-900">{t("demoAccounts")}</p>
          <p className="mt-0.5 text-xs text-amber-800">{t("demoHint")} <code>Demo@123456</code></p>
          <div className="mt-2 grid grid-cols-2 gap-1">
            {demoAccounts.map((a) => (
              <button key={a.email} type="button" className="rounded px-2 py-1 text-left text-xs hover:bg-amber-100"
                onClick={() => {
                  if (emailRef.current && pwRef.current) {
                    emailRef.current.value = a.email;
                    pwRef.current.value = "Demo@123456";
                    formRef.current?.requestSubmit();
                  }
                }}>
                {a.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}
