import { NextResponse } from "next/server";
import { getSession, hasPerm } from "@/server/session";
import { listRequests, one, type ListFilters } from "@/server/queries";
import { requesterName } from "@/lib/requester-name";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const cell = (v: unknown) => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // CSV/formula injection guard
  return `"${s.replace(/"/g, '""')}"`;
};

/** CSV (UTF-8 with BOM, opens correctly in Excel) of the requests the user can see, with the list filters applied. */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!hasPerm(session, "request.export")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const sp = Object.fromEntries(new URL(req.url).searchParams) as ListFilters & Record<string, string>;
  delete (sp as Record<string, unknown>).ids;
  const rows = [];
  for (let page = 1; page <= 50; page++) {
    const r = await listRequests({ ...sp, page: String(page) }, session.userId, 200);
    rows.push(...r.rows);
    if (page >= r.pageCount) break;
  }
  const header = ["request_no", "type", "title", "status", "route", "classification", "total_amount_vnd", "company", "department", "requester", "created_at", "submitted_at", "approved_at", "current_stage"];
  const lines = rows.map((r) => {
    const inst = one(r.instance as never) as { current_stage: unknown } | null;
    const stage = one(inst?.current_stage as never) as { name_vi: string } | null;
    return [r.request_no, r.request_type, r.title, r.status, r.route_code, r.classification, r.total_amount,
      (one(r.company) as { name_vi: string } | null)?.name_vi, (one(r.department) as { name_vi: string } | null)?.name_vi,
      requesterName(r), r.created_at, r.submitted_at, r.approved_at,
      ["in_review", "pending_approval"].includes(r.status) ? stage?.name_vi : ""].map(cell).join(",");
  });
  const supabase = await createClient();
  await supabase.rpc("log_report_export", { p_report: "requests", p_rows: rows.length }).then(() => undefined, () => undefined);
  const body = "\uFEFF" + [header.join(","), ...lines].join("\r\n");
  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="fpi-requests-${stamp}.csv"`, "Cache-Control": "no-store" } });
}
