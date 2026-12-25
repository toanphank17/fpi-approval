import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type RouteColumn = { vi: string; en: string; hideInPrint?: boolean };

/**
 * Sign-off columns of the blank form for each route of a request type, read from the active workflow versions
 * (so the preview always matches the real approval steps), plus the FC check column signed on paper.
 */
export async function activeRouteColumns(supabase: SupabaseClient, type: "purchase" | "payment"): Promise<Record<string, RouteColumn[]>> {
  const { data: templates } = await supabase.from("workflow_templates").select("id, route_code").eq("request_type", type);
  const ids = (templates ?? []).map((t) => t.id);
  if (!ids.length) return {};
  const { data: versions } = await supabase.from("workflow_versions").select("id, template_id").eq("status", "active").in("template_id", ids);
  const vids = (versions ?? []).map((v) => v.id);
  if (!vids.length) return {};
  const { data: stages } = await supabase.from("workflow_stages").select("version_id, seq, name_vi, name_en, is_enabled, hide_in_print").in("version_id", vids).order("seq");
  const out: Record<string, RouteColumn[]> = {};
  for (const t of templates ?? []) {
    const v = (versions ?? []).find((x) => x.template_id === t.id);
    if (!v) continue;
    out[t.route_code] = [
      ...(stages ?? []).filter((s) => s.version_id === v.id && s.is_enabled)
        .map((s) => ({ vi: s.name_vi, en: s.name_en, hideInPrint: !!s.hide_in_print })),
      { vi: "FPI (FC) kiểm tra", en: "FPI (FC) check" },
    ];
  }
  return out;
}
