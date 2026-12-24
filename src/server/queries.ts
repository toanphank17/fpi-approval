import "server-only";
import { createClient } from "@/lib/supabase/server";

export type Named = { name_vi: string; name_en: string };
type One<T> = T | T[] | null;
export const one = <T,>(v: One<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);
export const pick = (n: Named | null | undefined, locale: string) => (n ? (locale === "vi" ? n.name_vi : n.name_en) : "—");

export const REQUEST_LIST_SELECT = `id, request_type, request_no, po_code, title, status, route_code, total_amount, classification, created_at, submitted_at,
  approved_at, requester_id, company_id, department_id, current_revision,
  requester:profiles!requests_requester_id_fkey(full_name), company:companies(name_vi, name_en), department:departments(name_vi, name_en),
  instance:workflow_instances!requests_active_instance_fk(status, current_stage:workflow_stages(name_vi, name_en))`;

export interface RequestRow {
  id: string; request_type: "purchase" | "payment"; request_no: string; po_code: string | null; title: string; status: string; route_code: string | null;
  total_amount: string; classification: string; created_at: string; submitted_at: string | null; approved_at: string | null;
  requester_id: string; company_id: string; department_id: string; current_revision: number;
  requester: One<{ full_name: string }>; company: One<Named>; department: One<Named>;
  instance: One<{ status: string; current_stage: One<Named> }>;
}

export interface ListFilters {
  scope?: string; type?: string; status?: string; q?: string; company?: string; department?: string; classification?: string;
  route?: string; from?: string; to?: string; sort?: string; page?: string; ids?: string[];
}

export const PAGE_SIZE = 20;

export async function listRequests(f: ListFilters, userId: string, pageSize = PAGE_SIZE) {
  const supabase = await createClient();
  let q = supabase.from("requests").select(REQUEST_LIST_SELECT, { count: "exact" });
  if (f.scope === "mine") q = q.eq("requester_id", userId);
  if (f.type === "purchase" || f.type === "payment") q = q.eq("request_type", f.type);
  if (f.status) q = q.in("status", f.status.split(",").slice(0, 10));
  if (f.company) q = q.eq("company_id", f.company);
  if (f.department) q = q.eq("department_id", f.department);
  if (f.classification) q = q.eq("classification", f.classification);
  if (f.route) q = q.eq("route_code", f.route);
  if (f.from) q = q.gte("request_date", f.from);
  if (f.to) q = q.lte("request_date", f.to);
  if (f.ids) q = q.in("id", f.ids.length ? f.ids : ["00000000-0000-0000-0000-000000000000"]);
  if (f.q) {
    // PostgREST filter values are escaped by stripping characters with syntactic meaning
    const term = f.q.replace(/[%,()*\\]/g, " ").trim().slice(0, 80);
    if (term) q = q.or(`request_no.ilike.*${term}*,po_code.ilike.*${term}*,title.ilike.*${term}*`);
  }
  const sort = f.sort ?? "newest";
  q = sort === "oldest" ? q.order("created_at", { ascending: true })
    : sort === "amount_desc" ? q.order("total_amount", { ascending: false })
    : sort === "amount_asc" ? q.order("total_amount", { ascending: true })
    : q.order("created_at", { ascending: false });
  const page = Math.max(1, Number(f.page ?? 1) || 1);
  q = q.range((page - 1) * pageSize, page * pageSize - 1);
  const { data, count, error } = await q;
  if (error) throw error;
  return { rows: (data ?? []) as unknown as RequestRow[], count: count ?? 0, page, pageCount: Math.max(1, Math.ceil((count ?? 0) / pageSize)) };
}

export async function getRefData() {
  const supabase = await createClient();
  const [companies, departments, roles, categories] = await Promise.all([
    supabase.from("companies").select("id, code, name_vi, name_en, company_type, parent_company_id, tax_code, address, phone, quotation_exception_enabled").order("company_type", { ascending: true }),
    supabase.from("departments").select("id, company_id, code, name_vi, name_en, is_active").order("code"),
    supabase.from("roles").select("id, code, name_vi, name_en, is_administrative").order("is_administrative").order("code"),
    supabase.from("document_categories").select("code, name_vi, name_en, sort_order").order("sort_order"),
  ]);
  return { companies: companies.data ?? [], departments: departments.data ?? [], roles: roles.data ?? [], categories: categories.data ?? [] };
}

export async function getInbox() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_inbox");
  if (error) throw error;
  const items = (data ?? []) as { task_id: string; request_id: string; stage_key: string; stage_name_vi: string; stage_name_en: string;
    due_at: string | null; created_at: string; revision_no: number; is_overdue: boolean; kind: string }[];
  const ids = Array.from(new Set(items.map((i) => i.request_id)));
  const reqs = ids.length ? (await supabase.from("requests").select(REQUEST_LIST_SELECT).in("id", ids)).data ?? [] : [];
  const map = new Map((reqs as unknown as RequestRow[]).map((r) => [r.id, r]));
  return items.map((i) => ({ ...i, request: map.get(i.request_id) })).filter((i) => i.request)
    .sort((a, b) => Number(b.is_overdue) - Number(a.is_overdue) || a.created_at.localeCompare(b.created_at));
}
