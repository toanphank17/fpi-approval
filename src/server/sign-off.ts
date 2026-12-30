import type { RequestBundle } from "@/server/request-bundle";
import { requesterName } from "@/lib/requester-name";

export type SignOffColumn = { vi: string; en: string; state: "submitted" | "approved" | "checked" | "pending" | "post_ok" | "post_exception" | "post_pending" | "none";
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
        who: submit ? requesterName(b.req as never) || null : null, at: submit?.created_at ?? null };
    }
    const task = [...b.tasks].reverse().find((t) => t.instance_id === inst.id && t.stage_id === st.id && t.is_valid);
    const approved = task?.status === "approved";
    // FPI (FC) and the factory accountant check, so they sign as "Checked", not "Approved" (Tom, 2026-12-30)
    const isCheck = ["fpi_team", "factory_accountant"].includes((st as { role?: { code?: string } | null }).role?.code ?? "");
    return { vi: st.name_vi, en: st.name_en, state: approved ? (isCheck ? "checked" : "approved") : task?.status === "pending" ? "pending" : "none",
      who: approved ? task?.completed_by_profile?.full_name ?? null : null, at: approved ? task?.completed_at ?? null : null,
      hideInPrint: !!(st as { hide_in_print?: boolean }).hide_in_print };
  });
  if (!inst.version?.post_review_enabled) {
    // FC checks the paper copy (Tom, 2026-12-24): the column stays on the form, signed by hand
    cols.push({ vi: "FPI (FC) kiểm tra", en: "FPI (FC) check", state: "none", who: null, at: null });
  } else {
    const pr = b.postReviews[0];
    const done = !!pr && pr.status !== "pending";
    cols.push({ vi: "FPI (FC) kiểm tra", en: "FPI (FC) check",
      state: done ? (pr.status === "ok" ? "post_ok" : "post_exception") : pr ? "post_pending" : "none",
      who: done ? pr.reviewer?.full_name ?? null : null, at: done ? pr.reviewed_at : null });
  }
  return cols;
}

export const SIGN_STATE: Record<SignOffColumn["state"], string> = {
  submitted: "Đã gửi / Submitted", approved: "Đã duyệt / Approved", checked: "Đã kiểm tra / Checked", pending: "Đang chờ / Pending",
  post_ok: "Đã kiểm tra / Checked", post_exception: "Ngoại lệ / Exception", post_pending: "Chờ hậu kiểm / Pending", none: "",
};
export const isSigned = (s: SignOffColumn["state"]) => s === "submitted" || s === "approved" || s === "checked" || s === "post_ok" || s === "post_exception";
