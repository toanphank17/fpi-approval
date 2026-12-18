"use client";
import { useTransition } from "react";
import { LogOut } from "lucide-react";
import { DropdownItem } from "@/components/ui/dropdown";
import { signOut } from "@/server/actions/auth";

/**
 * A <form> inside the menu is unmounted when the menu closes on select, before the browser submits it,
 * so the item calls the server action directly instead.
 */
export function SignOutItem({ label }: { label: string }) {
  const [pending, start] = useTransition();
  return (
    <DropdownItem disabled={pending} onSelect={() => start(async () => { await signOut(); })}>
      <LogOut className="size-4" />{label}
    </DropdownItem>
  );
}
