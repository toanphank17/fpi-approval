import type { RequestBundle } from "@/server/request-bundle";
import { one } from "@/server/queries";

export type SignOffColumn = { vi: string; en: string; state: "submitted" | "approved" | "pending" | "post_ok" | "post_exception" | "post_pending" | "none";
  who: string | null; at: string | null; hideInPrint?: boolean };

/**
 * The sign-off columns of the ĐNMH / ĐNTT form: one per stage of the active workflow (requester first),
 * plus the FPI post-review column when the route has one. Used by the web form view and the PDF.
 */
export function signOffColumns(b: RequestBundle): SignOffColumn[] | null {
  const inst = b.activeInstance;
  if (!inst) return null;
  const stages = b.stages.filter((x) => x.version_id === inst.workflow_version_id && x.is_enabled).sort((a, z) => a.seq - z.seq);
  const submit = [...b.actions].reverse().find((a) => a.action === "submit" || a.action === "resubmit");
  const cols: SignOffColumn[] = stages.map((st) => {
    if (st.stage_kind === "submission") {
      return { vi: st.name_vi, en: st.name_en, state: submit ? "submitted" : "none",
        who: submit ? (one(b.req.requester) as { full_name: string } | null)?.full_name ?? null : null, at: submit?.created_at ?? null };
    }
    const task = [...b.tasks].reverse().find((t) => t.instance_id === inst.id && t.stage_id === st.id && t.is_valid);
    const approved = task?.status === "approved";
    return { vi: st.name_vi, en: st.name_en, state: approved ? "approved" : task?.status === "pending" ? "pending" : "none",
      who: approved ? task?.completed_by_profile?.full_name ?? null : null, at: approved ? task?.completed_at ?? null : null,
      hideInPrint: !!(st as { hide_in_print?: boolean }).hide_in_print };
  });
  if (inst.version?.post_review_enabled) {
    const pr = b.postReviews[0];
    const done = !!pr && pr.status !== "pending";
    cols.push({ vi: "FPI hậu kiểm", en: "FPI post review",
      state: done ? (pr.status === "ok" ? "post_ok" : "post_exception") : pr ? "post_pending" : "none",
      who: done ? pr.reviewer?.full_name ?? null : null, at: done ? pr.reviewed_at : null });
  }
  return cols;
}

export const SIGN_STATE: Record<SignOffColumn["state"], string> = {
  submitted: "Đã gửi / Submitted", approved: "Đã duyệt / Approved", pending: "Đang chờ / Pending",
  post_ok: "Đạt / OK", post_exception: "Ngoại lệ / Exception", post_pending: "Chờ hậu kiểm / Pending", none: "",
};
export const isSigned = (s: SignOffColumn["state"]) => s === "submitted" || s === "approved" || s === "post_ok" || s === "post_exception";
