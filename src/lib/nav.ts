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
  // Quotations and suppliers are entered on the purchase form itself; PO references show on each request.
  { key: "purchasing", items: [
    { key: "newPurchase", href: "/requests/new?type=purchase", icon: "FilePlus2", any: ["request.create"] },
    { key: "purchaseRequests", href: "/requests?type=purchase", icon: "ShoppingCart" },
  ] },
  { key: "finance", items: [
    { key: "newPayment", href: "/requests/new?type=payment", icon: "FilePlus2", any: ["request.create"] },
    { key: "paymentRequests", href: "/requests?type=payment", icon: "Wallet" },
    { key: "paymentRecords", href: "/payment-records", icon: "Banknote", any: ["payment.record", "payment.confirm"] },
    { key: "postReview", href: "/post-review", icon: "ShieldCheck", any: ["post_review.perform"] },
  ] },
  { key: "documents", items: [
    { key: "process", href: "/process", icon: "Workflow" },
    { key: "approvedDocuments", href: "/documents?approved=1", icon: "FileCheck2" },
  ] },
  { key: "administration", items: [
    { key: "users", href: "/admin/users", icon: "Users", any: ["admin.users"] },
    { key: "manageRequests", href: "/admin/requests", icon: "Trash2", any: ["admin.roles_admin"] },
    { key: "suppliers", href: "/suppliers", icon: "Building2", any: ["supplier.manage"] },
    { key: "organization", href: "/admin/organization", icon: "Network", any: ["admin.org"] },
    { key: "workflows", href: "/admin/workflows", icon: "Settings2", any: ["admin.workflow"] },
    { key: "rules", href: "/admin/rules", icon: "GitBranch", any: ["admin.workflow"] },
    { key: "audit", href: "/admin/audit", icon: "ScrollText", any: ["audit.view"] },
    { key: "archive", href: "/admin/archive", icon: "HardDrive", any: ["admin.settings"] },
    { key: "settings", href: "/admin/settings", icon: "Settings", any: ["admin.settings"] },
  ] },
];

export function visibleNav(perms: Set<string>): NavSection[] {
  return NAV.map((s) => ({ ...s, items: s.items.filter((i) => !i.any || i.any.some((p) => perms.has(p))) })).filter((s) => s.items.length > 0);
}
