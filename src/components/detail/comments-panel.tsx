"use client";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { NativeSelect, Textarea } from "@/components/ui/input";
import { DateText } from "@/components/money";
import { addCommentAction } from "@/server/actions/requests";
import { useErrorText } from "@/components/use-error-text";

export function CommentsPanel({ requestId, comments, canComment, people }: {
  requestId: string; canComment: boolean; people: { id: string; full_name: string }[];
  comments: { id: string; body: string; created_at: string; revision_no: number; author: { id: string; full_name: string } | null }[];
}) {
  const t = useTranslations("detail");
  const router = useRouter();
  const errorText = useErrorText();
  const [body, setBody] = useState("");
  const [mention, setMention] = useState("");
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-4">
      {comments.length === 0 ? <p className="text-sm text-muted-foreground">{t("noComments")}</p> : (
        <ul className="flex flex-col gap-3">
          {comments.map((c) => (
            <li key={c.id} className="rounded-md border border-border p-3">
              <p className="text-xs text-muted-foreground"><span className="font-medium text-foreground">{c.author?.full_name}</span> · <DateText value={c.created_at} time /> · {t("revisionN", { n: c.revision_no })}</p>
              {/* rendered as plain text: React escapes content, no HTML is interpreted */}
              <p className="mt-1 whitespace-pre-wrap break-words text-sm">{c.body}</p>
            </li>
          ))}
        </ul>
      )}
      {canComment ? (
        <form className="flex flex-col gap-2" onSubmit={(e) => {
          e.preventDefault();
          if (!body.trim()) return;
          start(async () => {
            const r = await addCommentAction(requestId, body, mention ? [mention] : []);
            if (!r.ok) toast.error(errorText(r.error)); else { setBody(""); setMention(""); router.refresh(); }
          });
        }}>
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder={t("writeComment")} maxLength={4000} aria-label={t("writeComment")} />
          <div className="flex flex-wrap items-center gap-2">
            <NativeSelect className="w-60" value={mention} onChange={(e) => setMention(e.target.value)} aria-label={t("mention")}>
              <option value="">{t("mention")}</option>
              {people.map((p) => <option key={p.id} value={p.id}>@{p.full_name}</option>)}
            </NativeSelect>
            <Button type="submit" size="sm" disabled={pending || !body.trim()}>{t("postComment")}</Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
