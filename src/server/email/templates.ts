import { formatVnd } from "@/lib/domain/money";

export type EmailPayload = {
  request_no?: string; title?: string; request_type?: string; company_vi?: string; company_en?: string; requester?: string;
  amount?: string | null; stage_vi?: string | null; stage_en?: string | null; event?: string; path?: string; reason?: string; comment?: string;
  full_name?: string; email?: string; cc?: boolean;
  items?: DigestItem[]; week?: string;
};
type DigestItem = { id: string; no: string; title: string; route: string; status: string; amount: number | string | null; requester: string | null; company: string };
type Locale = "vi" | "en";


// Tom (2026-12-30): every email is headed with the Đại Phát company name, like the forms
/** Tom (2026-12-30): the subject line names the company too */
const SUBJECT_PREFIX = "[Đại Phát] ";
const DP_NAME_VI = "CÔNG TY TNHH SẢN XUẤT THƯƠNG MẠI QUỐC TẾ ĐẠI PHÁT";
const DP_NAME_EN = "DAI PHAT INTERNATIONAL TRADE PRODUCTION CO., LTD";
function letterhead(sub: string) {
  return `<tr><td style="background:#064E3B;color:#fff;padding:16px 24px;border-radius:10px 10px 0 0">`
    + `<div style="font-weight:700;font-size:15px;letter-spacing:.2px">${esc(DP_NAME_VI)}</div>`
    + `<div style="font-size:11px;opacity:.85;margin-top:2px">${esc(DP_NAME_EN)}</div>`
    + `<div style="font-size:12px;opacity:.85;margin-top:8px">${esc(sub)}</div></td></tr>`;
}

const SUBJECT: Record<string, Record<Locale, string>> = {
  request_submitted: { vi: "Đã gửi duyệt {no}", en: "{no} submitted for approval" },
  request_resubmitted: { vi: "Đã gửi duyệt lại {no}", en: "{no} resubmitted" },
  approval_required: { vi: "[Cần xử lý] {no} – {stage}", en: "[Action required] {no} – {stage}" },
  stage_approved: { vi: "{no} đã qua bước {stage}", en: "{no} passed {stage}" },
  request_returned: { vi: "{no} bị trả lại để chỉnh sửa", en: "{no} was returned for revision" },
  request_rejected: { vi: "{no} bị từ chối", en: "{no} was rejected" },
  fully_approved: { vi: "{no} đã được phê duyệt", en: "{no} has been fully approved" },
  fc_notice: { vi: "[Thông báo] {no} đã được Giám đốc nhà máy phê duyệt", en: "[For information] {no} was approved by the factory manager" },
  ceo_notice: { vi: "[Thông báo] {no} đã được phê duyệt xong", en: "[For information] {no} is fully approved" },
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
    footer: "Email tự động từ DP Approval. Vui lòng không trả lời email này.", reason: "Lý do" },
  en: { type: { purchase: "Purchase request", payment: "Payment request" }, no: "No.", title: "Title", company: "Company", requester: "Requester",
    amount: "Total amount", stage: "Stage", open: "Open request", note: "Sign in to view the details and decide. This link never approves anything automatically.",
    footer: "Automated email from DP Approval. Please do not reply.", reason: "Reason" },
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Renders a transactional email in the recipient's language. Links point to the request page, which requires sign-in. */
export function renderEmail(event: string, p: EmailPayload, locale: Locale, baseUrl: string) {
  if (event === "user_registered") return renderUserRegistered(p, locale, baseUrl);
  if (event === "cfo_weekly_digest") return renderCfoDigest(p, locale, baseUrl);
  const L = LABELS[locale];
  const stage = (locale === "vi" ? p.stage_vi : p.stage_en) ?? "";
  const subjectTpl = SUBJECT[event]?.[locale] ?? `${event} {no}`;
  const subject = SUBJECT_PREFIX + (p.cc ? "[CC] " : "") + subjectTpl.replace("{no}", p.request_no ?? "").replace("{stage}", stage).replace(/ – $/, "");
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
${letterhead(`DP Approval · ${typeLabel}`)}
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
${letterhead(heading)}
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
  const subject = SUBJECT_PREFIX + SUBJECT.user_registered[locale].replace("{name}", p.full_name ?? p.email ?? "");
  const url = new URL(p.path && p.path.startsWith("/admin/users") ? p.path : "/admin/users", baseUrl).toString();
  return frame(locale, "DP Approval", subject, [[U.name, p.full_name ?? ""], [U.email, p.email ?? ""]], url, U.open, U.note);
}

const STATUS: Record<Locale, Record<string, string>> = {
  vi: { submitted: "Đã gửi", in_review: "Đang kiểm tra", pending_approval: "Chờ duyệt", returned: "Trả lại", approved: "Đã duyệt",
        rejected: "Từ chối", in_execution: "Đang thực hiện", completed: "Hoàn tất", archived: "Lưu trữ" },
  en: { submitted: "Submitted", in_review: "In review", pending_approval: "Pending approval", returned: "Returned", approved: "Approved",
        rejected: "Rejected", in_execution: "In execution", completed: "Completed", archived: "Archived" },
};
const DIGEST = {
  vi: { subject: "Tổng hợp ĐNMH tuyến A, B – tuần {week}", intro: "Các đề nghị mua hàng tuyến A và B được gửi hoặc kết thúc trong 7 ngày qua ({n} phiếu, tổng {total}).",
        cols: ["Số", "Tuyến", "Tiêu đề", "Người đề nghị", "Số tiền", "Trạng thái"], open: "Mở danh sách đề nghị", note: "Email chỉ để thông báo, không cần duyệt." },
  en: { subject: "Weekly summary of route A and B purchase requests – {week}", intro: "Route A and B purchase requests submitted or finished in the last 7 days ({n} requests, total {total}).",
        cols: ["No.", "Route", "Title", "Requester", "Amount", "Status"], open: "Open requests", note: "For information only; no approval needed." },
};

/** Weekly summary of route A/B purchase requests for the CFO (information only). */
function renderCfoDigest(p: EmailPayload, locale: Locale, baseUrl: string) {
  const D = DIGEST[locale]; const L = LABELS[locale];
  const items = p.items ?? [];
  const total = items.reduce((a, i) => a + (Number(i.amount) || 0), 0);
  const subject = SUBJECT_PREFIX + D.subject.replace("{week}", p.week ?? "");
  const intro = D.intro.replace("{n}", String(items.length)).replace("{total}", formatVnd(String(total), locale));
  const listUrl = new URL("/requests?type=purchase", baseUrl).toString();
  const cell = "padding:6px 8px;border-bottom:1px solid #E2E8F0;vertical-align:top";
  const rows = items.map((i) => {
    const url = new URL(`/requests/${encodeURIComponent(i.id)}`, baseUrl).toString();
    return `<tr><td style="${cell};white-space:nowrap"><a href="${esc(url)}" style="color:#047857">${esc(i.no ?? "")}</a></td><td style="${cell}">${esc(i.route ?? "")}</td>`
      + `<td style="${cell}">${esc(i.title ?? "")}</td><td style="${cell}">${esc(i.requester ?? "")}</td>`
      + `<td style="${cell};text-align:right;white-space:nowrap">${esc(formatVnd(String(i.amount ?? 0), locale))}</td><td style="${cell}">${esc(STATUS[locale][i.status] ?? i.status)}</td></tr>`;
  }).join("");
  const html = `<!doctype html><html lang="${locale}"><body style="margin:0;background:#F8FAFC;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0F172A">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 0"><tr><td align="center">
<table role="presentation" width="720" cellpadding="0" cellspacing="0" style="max-width:720px;width:100%;background:#fff;border:1px solid #E2E8F0;border-radius:10px">
${letterhead("DP Approval")}
<tr><td style="padding:24px"><h1 style="margin:0 0 8px;font-size:18px">${esc(subject)}</h1><p style="margin:0 0 16px;font-size:14px">${esc(intro)}</p>
<table cellpadding="0" cellspacing="0" style="width:100%;font-size:13px;border-collapse:collapse"><tr>${D.cols.map((c) => `<th style="text-align:left;padding:6px 8px;background:#F1F5F9;border-bottom:1px solid #E2E8F0">${esc(c)}</th>`).join("")}</tr>${rows}</table>
<p style="margin:24px 0"><a href="${esc(listUrl)}" style="background:#047857;color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;display:inline-block;font-weight:600">${esc(D.open)}</a></p>
<p style="font-size:12px;color:#64748B;margin:0">${esc(D.note)}</p></td></tr>
<tr><td style="padding:12px 24px;border-top:1px solid #E2E8F0;font-size:12px;color:#64748B">${esc(L.footer)}</td></tr></table></td></tr></table></body></html>`;
  const text = `${subject}\n\n${intro}\n\n${items.map((i) => `${i.no} | ${i.route} | ${i.title} | ${i.requester ?? ""} | ${formatVnd(String(i.amount ?? 0), locale)} | ${STATUS[locale][i.status] ?? i.status}`).join("\n")}\n\n${D.open}: ${listUrl}\n${D.note}\n\n${L.footer}`;
  return { subject, html, text };
}
