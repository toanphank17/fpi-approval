import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { REQUEST_LIST_SELECT, one, type RequestRow, type Named } from "./queries";

export interface Stage { id: string; stage_key: string; seq: number; name_vi: string; name_en: string; stage_kind: string; is_enabled: boolean;
  assignment_company: string; allowed_actions: string[]; sla_hours: number | null; role: Named & { code: string } | null }
export interface Task { id: string; instance_id: string; stage_id: string; seq: number; revision_no: number; status: string; is_valid: boolean;
  due_at: string | null; created_at: string; completed_at: string | null; decision_comment: string | null; invalidated_reason: string | null;
  completed_by_profile: { full_name: string } | null }
export interface DocVersion { id: string; document_id: string; version_no: number; original_filename: string; mime_type: string; file_size: number;
  sha256: string; uploaded_at: string; is_locked: boolean; status: string; request_revision: number; stage_key: string | null; uploader: { full_name: string } | null }
export interface Doc { id: string; category: string; title: string; current_version_no: number; is_removed: boolean; created_by: string; versions: DocVersion[] }

/** a ĐNMH paid by a ĐNTT; used = what other sent ĐNTTs already ask for it (null when unknown) */
export type PurchaseLink = { purchase_request_id: string; used: string | null; documents?: Doc[];
  purchase: { id: string; request_no: string; title: string; total_amount: string; status: string; request_date?: string } | null };
export type LinkSummary = { approved_amount: string; paid_total: string; pending_total: string; linked_count: number };

/** `client` is for server jobs (the Drive archive) that read with the service role instead of the signed-in user. */
export async function getRequestBundle(id: string, client?: SupabaseClient) {
  const supabase = client ?? await createClient();
  const { data: base } = await supabase.from("requests").select(REQUEST_LIST_SELECT + ", lock_version, request_date, active_instance_id, duplicated_from, rejected_at, completed_at").eq("id", id).maybeSingle();
  if (!base) return null;
  const req = base as unknown as RequestRow & { lock_version: number; request_date: string; active_instance_id: string | null; rejected_at: string | null; completed_at: string | null };

  const [purchase, items, quotations, payment, paymentItems, instances, tasks, actions, returns, docs, comments, revisions, postReviews,
    paymentRecords, flags, ctx, checklist, submission] = await Promise.all([
    req.request_type === "purchase" ? supabase.from("purchase_requests").select("*").eq("request_id", id).maybeSingle() : Promise.resolve({ data: null }),
    req.request_type === "purchase" ? supabase.from("purchase_request_items").select("*").eq("request_id", id).order("line_no") : Promise.resolve({ data: [] }),
    req.request_type === "purchase" ? supabase.from("supplier_quotations").select("*, supplier:suppliers(id, code, name, contact_name, phone, email), items:supplier_quotation_items(id, pr_item_id, quantity, unit_price, subtotal)").eq("request_id", id).order("position", { nullsFirst: false }).order("created_at") : Promise.resolve({ data: [] }),
    req.request_type === "payment" ? supabase.from("payment_requests").select("*, related:requests!payment_requests_related_purchase_request_id_fkey(id, request_no, title, total_amount, status), supplier:suppliers(id, name)").eq("request_id", id).maybeSingle() : Promise.resolve({ data: null }),
    req.request_type === "payment" ? supabase.from("payment_request_items").select("*").eq("request_id", id).order("line_no") : Promise.resolve({ data: [] }),
    supabase.from("workflow_instances").select("id, status, route_code, workflow_version_id, current_stage_id, started_revision, started_at, ended_at, version:workflow_versions(version_no, post_review_enabled, template:workflow_templates(code, name_vi, name_en))").eq("request_id", id).order("started_at"),
    supabase.from("approval_tasks").select("id, instance_id, stage_id, seq, revision_no, status, is_valid, due_at, created_at, completed_at, decision_comment, invalidated_reason, completed_by_profile:profiles!approval_tasks_completed_by_fkey(full_name)").eq("request_id", id).order("created_at"),
    supabase.from("approval_actions").select("id, action, revision_no, comment, created_at, stage_id, actor:profiles!approval_actions_actor_id_fkey(full_name)").eq("request_id", id).order("created_at"),
    supabase.from("return_actions").select("id, from_stage_id, to_stage_id, reason, created_at, approval_action_id").eq("request_id", id).order("created_at"),
    supabase.from("documents").select("id, category, title, current_version_no, is_removed, created_by, versions:document_versions(id, document_id, version_no, original_filename, mime_type, file_size, sha256, uploaded_at, is_locked, status, request_revision, stage_key, uploader:profiles!document_versions_uploaded_by_fkey(full_name))").eq("request_id", id).order("created_at"),
    supabase.from("comments").select("id, body, created_at, revision_no, mentions, author:profiles!comments_author_id_fkey(id, full_name)").eq("request_id", id).order("created_at"),
    supabase.from("request_revisions").select("id, revision_no, snapshot, content_hash, changed_fields, sensitive_changed, reason, created_at, author:profiles!request_revisions_created_by_fkey(full_name)").eq("request_id", id).order("revision_no", { ascending: false }),
    supabase.from("post_reviews").select("id, status, result_note, reviewed_at, created_at, due_at, reviewer:profiles!post_reviews_reviewed_by_fkey(full_name)").eq("request_id", id),
    req.request_type === "payment" ? supabase.from("payment_records").select("*, recorder:profiles!payment_records_recorded_by_fkey(full_name), confirmer:profiles!payment_records_confirmed_by_fkey(full_name)").eq("request_id", id).order("recorded_at") : Promise.resolve({ data: [] }),
    supabase.rpc("request_flags", { p_request: id }),
    supabase.rpc("my_edit_context", { p_request: id }),
    supabase.rpc("document_checklist", { p_request: id }),
    supabase.rpc("submission_check", { p_request: id }),
  ]);

  const instanceList = (instances.data ?? []) as unknown as { id: string; status: string; route_code: string; workflow_version_id: string; current_stage_id: string | null;
    started_revision: number; started_at: string; ended_at: string | null; version: { version_no: number; post_review_enabled: boolean; template: { code: string } & Named } | null }[];
  const activeInstance = instanceList.find((i) => i.id === req.active_instance_id) ?? instanceList.at(-1) ?? null;
  const versionIds = Array.from(new Set(instanceList.map((i) => i.workflow_version_id)));
  const stages = versionIds.length
    ? ((await supabase.from("workflow_stages").select("*, role:roles(code, name_vi, name_en)").in("version_id", versionIds).order("seq")).data ?? [])
    : [];
  let linkSummary: LinkSummary | null = null;
  const pay = payment.data as Record<string, unknown> | null;
  if (pay?.related_purchase_request_id) {
    const { data } = await supabase.rpc("purchase_payment_summary", { p_purchase: pay.related_purchase_request_id as string, p_exclude_payment: id });
    linkSummary = (data as LinkSummary[] | null)?.[0] ?? null;
  }
  // Tom (2026-12-31): a ĐNTT can pay several ĐNMH. Before payment_many_purchases.sql runs there is only the one related ĐNMH.
  let purchaseLinks: PurchaseLink[] = [];
  if (pay) {
    const { data: links, error: linkErr } = await supabase.from("payment_purchase_links")
      .select("purchase_request_id, position, purchase:requests!payment_purchase_links_purchase_request_id_fkey(id, request_no, title, total_amount, status, request_date)")
      .eq("payment_request_id", id).order("position");
    const rel = one(pay.related as never) as PurchaseLink["purchase"] | null;
    purchaseLinks = !linkErr && links?.length
      ? links.map((l) => ({ purchase_request_id: l.purchase_request_id as string, purchase: one(l.purchase as never) as PurchaseLink["purchase"] | null, used: null }))
      : rel ? [{ purchase_request_id: rel.id, purchase: rel, used: null }] : [];
    if (purchaseLinks.length && !linkErr) {
      const { data: rem } = await supabase.rpc("purchases_remaining", { p_purchases: purchaseLinks.map((l) => l.purchase_request_id), p_payment: id });
      for (const l of purchaseLinks) l.used = ((rem ?? []) as { purchase_id: string; used: string }[]).find((x) => x.purchase_id === l.purchase_request_id)?.used ?? null;
    }
    // the ĐNMH's own attachments show on the ĐNTT, so nobody uploads them again (Tom, 2026-12-31)
    if (purchaseLinks.length) {
      const { data: pdocs } = await supabase.from("documents").select("id, request_id, category, title, current_version_no, is_removed, created_by, versions:document_versions(id, document_id, version_no, original_filename, mime_type, file_size, sha256, uploaded_at, is_locked, status, request_revision, stage_key, uploader:profiles!document_versions_uploaded_by_fkey(full_name))")
        .in("request_id", purchaseLinks.map((l) => l.purchase_request_id)).eq("is_removed", false).order("created_at");
      for (const l of purchaseLinks) l.documents = ((pdocs ?? []) as unknown as (Doc & { request_id: string })[]).filter((d) => d.request_id === l.purchase_request_id);
    }
  }
  const { data: tokenRow } = await supabase.from("verification_tokens").select("token, revision_no").eq("request_id", id).order("revision_no", { ascending: false }).limit(1).maybeSingle();

  return {
    req,
    purchase: purchase.data as Record<string, unknown> | null,
    items: (items.data ?? []) as { id: string; line_no: number; item_code: string | null; item_name: string; specification: string | null; unit: string; quantity: string; unit_price: string; subtotal: string; notes: string | null }[],
    quotations: (quotations.data ?? []) as unknown as Quotation[],
    payment: pay,
    paymentItems: (paymentItems.data ?? []) as { id: string; line_no: number; description: string; amount: string; notes: string | null; purchase_request_id?: string | null }[],
    purchaseLinks,
    instances: instanceList,
    activeInstance,
    stages: (stages as unknown as (Stage & { version_id: string })[]).map((s) => ({ ...s, role: one(s.role as never) as Stage["role"] })),
    tasks: (tasks.data ?? []).map((t) => ({ ...t, completed_by_profile: one(t.completed_by_profile as never) })) as Task[],
    actions: (actions.data ?? []).map((a) => ({ ...a, actor: one(a.actor as never) as { full_name: string } | null })) as { id: string; action: string; revision_no: number; comment: string | null; created_at: string; stage_id: string | null; actor: { full_name: string } | null }[],
    returns: (returns.data ?? []) as { id: string; from_stage_id: string; to_stage_id: string; reason: string; created_at: string; approval_action_id: string }[],
    documents: ((docs.data ?? []) as unknown as Doc[]).map((d) => ({ ...d, versions: d.versions.map((v) => ({ ...v, uploader: one(v.uploader as never) })).sort((a, b) => b.version_no - a.version_no) })),
    comments: (comments.data ?? []).map((c) => ({ ...c, author: one(c.author as never) as { id: string; full_name: string } | null })) as { id: string; body: string; created_at: string; revision_no: number; author: { id: string; full_name: string } | null }[],
    revisions: (revisions.data ?? []).map((r) => ({ ...r, author: one(r.author as never) as { full_name: string } | null })) as { id: string; revision_no: number; snapshot: Record<string, unknown>; content_hash: string; changed_fields: string[]; sensitive_changed: boolean; reason: string; created_at: string; author: { full_name: string } | null }[],
    postReviews: (postReviews.data ?? []).map((p) => ({ ...p, reviewer: one(p.reviewer as never) as { full_name: string } | null })) as { id: string; status: string; result_note: string | null; reviewed_at: string | null; created_at: string; due_at: string | null; reviewer: { full_name: string } | null }[],
    paymentRecords: (paymentRecords.data ?? []).map((p: Record<string, unknown>) => ({ ...p, recorder: one(p.recorder as never), confirmer: one(p.confirmer as never) })) as PaymentRecord[],
    flags: (flags.data ?? []) as { code: string; refs?: string[]; excess?: string }[],
    ctx: ((ctx.data ?? []) as { party: string; fields: string[]; can_upload: boolean; can_replace: boolean; task_id: string | null; stage_key: string }[])[0] ?? null,
    checklist: (checklist.data ?? []) as { category: string; name_vi: string; name_en: string; stage_key: string; is_required: boolean; applies: boolean; present: boolean }[],
    submission: submission.data as { errors: string[]; route: string | null; amount: string } | null,
    linkSummary,
    verificationToken: tokenRow as { token: string; revision_no: number } | null,
  };
}

export type RequestBundle = NonNullable<Awaited<ReturnType<typeof getRequestBundle>>>;
export interface Quotation { id: string; supplier_id: string; quotation_ref: string | null; quotation_date: string | null; contact_info: string | null;
  delivery_lead_time: string | null; payment_terms: string | null; warranty: string | null; freight_cost: string; other_cost: string; vat_rate: string;
  is_comparable: boolean; subtotal: string; vat_amount: string; total_payable: string; notes: string | null;
  supplier: { id: string; code: string; name: string; contact_name: string | null; phone: string | null; email: string | null } | null;
  items: { id: string; pr_item_id: string; quantity: string; unit_price: string; subtotal: string }[] }
export interface PaymentRecord { id: string; amount: string; paid_at: string; method: string; bank_reference: string | null; evidence_document_id: string | null;
  status: string; recorded_by: string; recorded_at: string; confirmed_at: string | null; note: string | null; recorder: { full_name: string } | null; confirmer: { full_name: string } | null }
