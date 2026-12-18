import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SetPasswordForm } from "./form";

export default async function SetPasswordPage() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  const t = await getTranslations("auth");
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <h1 className="text-xl font-semibold">{t("setPasswordTitle")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{data.user.email}</p>
        <SetPasswordForm />
      </div>
    </main>
  );
}
