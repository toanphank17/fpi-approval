import Link from "next/link";
import { Bell, KeyRound, LogOut, User } from "lucide-react";
import { getTranslations, getLocale } from "next-intl/server";
import { signOut } from "@/server/actions/auth";
import { LanguageSwitcher } from "./language-switcher";
import { MobileNavButton } from "./sidebar";
import { GlobalSearch } from "./global-search";
import { Dropdown, DropdownContent, DropdownItem, DropdownLabel, DropdownSeparator, DropdownTrigger } from "@/components/ui/dropdown";
import type { SessionInfo } from "@/server/session";

export async function Header({ session, unread }: { session: SessionInfo; unread: number }) {
  const t = await getTranslations("common");
  const tn = await getTranslations("nav");
  const locale = (await getLocale()) as "vi" | "en";
  const roleNames = Array.from(new Set(session.roles.map((r) => (locale === "vi" ? r.nameVi : r.nameEn)))).join(", ");
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-card/95 px-3 backdrop-blur sm:px-4">
      <MobileNavButton />
      <GlobalSearch />
      <div className="ml-auto flex items-center gap-2">
        <LanguageSwitcher current={locale} />
        <Link href="/notifications" className="relative rounded-md p-2 hover:bg-muted" aria-label={`${tn("notifications")} (${unread})`}>
          <Bell className="size-5 text-muted-foreground" />
          {unread > 0 ? (
            <span className="absolute right-1 top-1 grid min-w-4 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-4 text-white">
              {unread > 99 ? "99+" : unread}
            </span>
          ) : null}
        </Link>
        <Dropdown>
          <DropdownTrigger className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-muted" aria-label={t("profile")}>
            <span className="grid size-8 place-items-center rounded-full bg-selected text-xs font-semibold text-primary">
              {session.fullName.replace(/^Demo\s+/, "").split(" ").filter(Boolean).slice(-1)[0]?.[0] ?? <User className="size-4" />}
            </span>
            <span className="hidden max-w-40 truncate text-left text-sm sm:block">
              <span className="block truncate font-medium leading-tight">{session.fullName}</span>
              <span className="block truncate text-xs text-muted-foreground leading-tight">{roleNames}</span>
            </span>
          </DropdownTrigger>
          <DropdownContent>
            <DropdownLabel>{session.email}</DropdownLabel>
            <DropdownSeparator />
            <DropdownItem asChild>
              <Link href="/account"><KeyRound className="size-4" />{t("profile")}</Link>
            </DropdownItem>
            <form action={signOut}>
              <DropdownItem asChild>
                <button type="submit" className="w-full"><LogOut className="size-4" />{t("signOut")}</button>
              </DropdownItem>
            </form>
          </DropdownContent>
        </Dropdown>
      </div>
    </header>
  );
}
