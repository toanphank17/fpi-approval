import { formatVnd } from "@/lib/domain/money";

export type EmailPayload = {
  request_no?: string; title?: string; request_type?: string; company_vi?: string; company_en?: string; requester?: string;
  amount?: string | null; stage_vi?: string | null; stage_en?: string | null; event?: string; path?: string; reason?: string; comment?: string;
  full_name?: string; email?: string; cc?: boolean;
};
type Locale = "vi" | "en";

const SUBJECT: Record<string, Record<Locale, string>> = {
  request_submitted: { vi: "Đã gửi duyệt {no}", en: "{no} submitted for approval" },
  request_resubmitted: { vi: "Đã gửi duyệt lại {no}", en: "{no} resubmitted" },
  approval_required: { vi: "[Cần xử lý] {no} – {stage}", en: "[Action required] {no} – {stage}" },
  stage_approved: { vi: "{no} đã qua bước {stage}", en: "{no} passed {stage}" },
  request_returned: { vi: "{no} bị trả lại để chỉnh sửa", en: "{no} was returned for revision" },
  request_rejected: { vi: "{no} bị từ chối", en: "{no} was rejected" },
  fully_approved: { vi: "{no} đã được phê duyệt", en: "{no} has been fully approved" },
  overdue_approval: { vi: "[Quá hạn] {no} – {stage}", en: "[Overdue] {no} – {stage}" },
  post_review_required: { vi: "[Hậu kiểm] {no}", en: "[Post-review] {no}" },
  post_review_exception: { vi: "[Ngoại lệ hậu kiểm] {no}", en: "[Post-review exception] {no}" },
  post_review_completed: { vi: "{no} đã được FPI hậu kiểm xong", en: "{no} has passed FPI post-review" },
  payment_recorded: { vi: "Đã ghi nhận thanh toán cho {no}", en: "Payment recorded for {no}" },
  mentioned: { vi: "Bạn được nhắc đến trong {no}", en: "You were mentioned in {no}" },
  comment_added: { vi: "Bình luận mới trong {no}", en: "New comment on {no}" },
  user_registered: { vi: "[Cần cấp quyền] {name} vừa đăng ký tài khoản", en: "[Access request] {name} signed up" },
};

const USER_REG = {
  vi: { name: "Họ và tên", email: "Email", open: "Cấp quyền", note: "Tài khoản mới chưa có quyền truy cập dữ liệu cho đến khi bạn gán vai trò và công ty." },
  en: { name: "Full name", email: "Email", open: "Grant access", note: "The new account cannot see any data until you assign a role and company." },
};

const LABELS = {
  vi: { type: { purchase: "Đề nghị mua hàng", payment: "Đề nghị thanh toán" }, no: "Số", title: "Tiêu đề", company: "Công ty", requester: "Người đề nghị",
    amount: "Tổng tiền", stage: "Bước", open: "Mở yêu cầu", note: "Đăng nhập vào hệ thống để xem chi tiết và ra quyết định. Liên kết này không tự động phê duyệt.",
    footer: "Email tự động từ FPI Approval System. Vui lòng không trả lời email này.", reason: "Lý do" },
  en: { type: { purchase: "Purchase request", payment: "Payment request" }, no: "No.", title: "Title", company: "Company", requester: "Requester",
    amount: "Total amount", stage: "Stage", open: "Open request", note: "Sign in to view the details and decide. This link never approves anything automatically.",
    footer: "Automated email from FPI Approval System. Please do not reply.", reason: "Reason" },
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Renders a transactional email in the recipient's language. Links point to the request page, which requires sign-in. */
export function renderEmail(event: string, p: EmailPayload, locale: Locale, baseUrl: string) {
  if (event === "user_registered") return renderUserRegistered(p, locale, baseUrl);
  const L = LABELS[locale];
  const stage = (locale === "vi" ? p.stage_vi : p.stage_en) ?? "";
  const subjectTpl = SUBJECT[event]?.[locale] ?? `${event} {no}`;
  const subject = (p.cc ? "[CC] " : "") + subjectTpl.replace("{no}", p.request_no ?? "").replace("{stage}", stage).replace(/ – $/, "");
  const url = new URL(p.path && p.path.startsWith("/requests/") ? p.path : "/inbox", baseUrl).toString();
  const rows: [string, string][] = [
    [L.no, p.request_no ?? ""],
    [L.title, p.title ?? ""],
    [L.company, (locale === "vi" ? p.company_vi : p.company_en) ?? ""],
    [L.requester, p.requester ?? ""],
  ];
  if (p.amount) rows.push([L.amount, formatVnd(p.amount, locale)]);
  if (stage) rows.push([L.stage, stage]);
  if (p.reason) rows.push([L.reason, p.reason]);
  const typeLabel = p.request_type === "payment" ? L.type.payment : L.type.purchase;
  const html = `<!doctype html><html lang="${locale}"><body style="margin:0;background:#F8FAFC;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0F172A">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#fff;border:1px solid #E2E8F0;border-radius:10px">
<tr><td style="background:#064E3B;color:#fff;padding:16px 24px;border-radius:10px 10px 0 0;font-weight:600">FPI Approval System · ${esc(typeLabel)}</td></tr>
<tr><td style="padding:24px"><h1 style="margin:0 0 16px;font-size:18px">${esc(subject)}</h1>
<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-size:14px">${rows.map(([k, v]) => `<tr><td style="padding:4px 0;color:#64748B;width:140px;vertical-align:top">${esc(k)}</td><td style="padding:4px 0">${esc(v)}</td></tr>`).join("")}</table>
<p style="margin:24px 0"><a href="${esc(url)}" style="background:#047857;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;display:inline-block;font-weight:600">${esc(L.open)}</a></p>
<p style="font-size:12px;color:#64748B;margin:0">${esc(L.note)}</p></td></tr>
<tr><td style="padding:12px 24px;border-top:1px solid #E2E8F0;font-size:12px;color:#64748B">${esc(L.footer)}</td></tr></table></td></tr></table></body></html>`;
  const text = `${subject}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${L.open}: ${url}\n${L.note}\n\n${L.footer}`;
  return { subject, html, text };
}

function frame(locale: Locale, heading: string, subject: string, rows: [string, string][], url: string, button: string, note: string) {
  const L = LABELS[locale];
  const html = `<!doctype html><html lang="${locale}"><body style="margin:0;background:#F8FAFC;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0F172A">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#fff;border:1px solid #E2E8F0;border-radius:10px">
<tr><td style="background:#064E3B;color:#fff;padding:16px 24px;border-radius:10px 10px 0 0;font-weight:600">${esc(heading)}</td></tr>
<tr><td style="padding:24px"><h1 style="margin:0 0 16px;font-size:18px">${esc(subject)}</h1>
<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-size:14px">${rows.map(([k, v]) => `<tr><td style="padding:4px 0;color:#64748B;width:140px;vertical-align:top">${esc(k)}</td><td style="padding:4px 0">${esc(v)}</td></tr>`).join("")}</table>
<p style="margin:24px 0"><a href="${esc(url)}" style="background:#047857;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;display:inline-block;font-weight:600">${esc(button)}</a></p>
<p style="font-size:12px;color:#64748B;margin:0">${esc(note)}</p></td></tr>
<tr><td style="padding:12px 24px;border-top:1px solid #E2E8F0;font-size:12px;color:#64748B">${esc(L.footer)}</td></tr></table></td></tr></table></body></html>`;
  const text = `${subject}\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\n${button}: ${url}\n${note}\n\n${L.footer}`;
  return { subject, html, text };
}

/** Tells a user administrator that someone verified a new self-registered account and is waiting for a role. */
function renderUserRegistered(p: EmailPayload, locale: Locale, baseUrl: string) {
  const U = USER_REG[locale];
  const subject = SUBJECT.user_registered[locale].replace("{name}", p.full_name ?? p.email ?? "");
  const url = new URL(p.path && p.path.startsWith("/admin/users") ? p.path : "/admin/users", baseUrl).toString();
  return frame(locale, "FPI Approval System", subject, [[U.name, p.full_name ?? ""], [U.email, p.email ?? ""]], url, U.open, U.note);
}
