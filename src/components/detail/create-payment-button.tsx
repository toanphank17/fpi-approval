"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createPaymentFromPurchaseAction } from "@/server/actions/requests";
import { useErrorText } from "@/components/use-error-text";

/** On an approved purchase request: start a payment request already linked to it. */
export function CreatePaymentButton({ purchaseId }: { purchaseId: string }) {
  const router = useRouter();
  const errorText = useErrorText();
  const [pending, start] = useTransition();
  return (
    <Button size="sm" disabled={pending} onClick={() => start(async () => {
      const r = await createPaymentFromPurchaseAction(purchaseId);
      if (!r.ok) { toast.error(errorText(r.error)); return; }
      router.push(`/requests/${r.data}/edit`);
    })}><Wallet />{pending ? "…" : "Tạo đề nghị thanh toán"}</Button>
  );
}
