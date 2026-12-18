import { getRequestConfig } from "next-intl/server";
import { cookies } from "next/headers";

export const LOCALES = ["vi", "en"] as const;
export type AppLocale = (typeof LOCALES)[number];
export const LOCALE_COOKIE = "NEXT_LOCALE";

export default getRequestConfig(async () => {
  const store = await cookies();
  const raw = store.get(LOCALE_COOKIE)?.value;
  const locale: AppLocale = raw === "en" ? "en" : "vi";
  const messages = locale === "en" ? (await import("../messages/en")).default : (await import("../messages/vi")).default;
  return { locale, messages, timeZone: "Asia/Ho_Chi_Minh" };
});
