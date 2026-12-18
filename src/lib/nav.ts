import type { Permission } from "@/server/session";

export interface NavItem { key: string; href: string; icon: string; any?: Permission[] }
export interface NavSection { key: string; items: NavItem[] }

/** Permission-aware navigation. An item without `any` is shown to every signed-in user. */
export const NAV: NavSection[] = [
  { key: "workspace", items: [
    { key: "dashboard", href: "/dashboard", icon: "LayoutDashboard" },
    { key: "inbox", href: "/inbox", icon: "Inbox" },
    { key: "myRequests", href: "/requests?scope=mine", icon: "FileText", any: ["request.create"] },
    { key: "allRequests", href: "/requests", icon: "Files" },
    { key: "notifications", href: "/notifications", icon: "Bell" },
  ] },
  { key: "purchasing", items: [
    { key: "purchaseRequests", href: "/requests?type=purchase", icon: "ShoppingCart" },
    { key: "quotations", href: "/quotations", icon: "Scale", any: ["request.create", "request.view_company", "request.view_all"] },
    { key: "suppliers", href: "/suppliers", icon: "Building2", any: ["supplier.manage", "request.create", "request.view_all"] },
    { key: "poReferences", href: "/po-references", icon: "ClipboardList", any: ["purchase.record_execution", "request.view_company", "request.view_all"] },
  ] },
  { key: "finance", items: [
    { key: "paymentRequests", href: "/requests?type=payment", icon: "Wallet" },
    { key: "paymentRecords", href: "/payment-records", icon: "Banknote", any: ["payment.record", "payment.confirm", "request.view_all", "request.view_company"] },
    { key: "postReview", href: "/post-review", icon: "ShieldCheck", any: ["post_review.perform", "request.view_all"] },
  ] },
  { key: "documents", items: [
    { key: "documentCenter", href: "/documents", icon: "FolderOpen" },
    { key: "approvedDocuments", href: "/documents?approved=1", icon: "FileCheck2" },
  ] },
  { key: "administration", items: [
    { key: "organization", href: "/admin/organization", icon: "Network", any: ["admin.org"] },
    { key: "users", href: "/admin/users", icon: "Users", any: ["admin.users"] },
    { key: "workflows", href: "/admin/workflows", icon: "Workflow", any: ["admin.workflow"] },
    { key: "rules", href: "/admin/rules", icon: "GitBranch", any: ["admin.workflow"] },
    { key: "audit", href: "/admin/audit", icon: "ScrollText", any: ["audit.view"] },
    { key: "settings", href: "/admin/settings", icon: "Settings", any: ["admin.settings"] },
  ] },
];

export function visibleNav(perms: Set<string>): NavSection[] {
  return NAV.map((s) => ({ ...s, items: s.items.filter((i) => !i.any || i.any.some((p) => perms.has(p))) })).filter((s) => s.items.length > 0);
}
