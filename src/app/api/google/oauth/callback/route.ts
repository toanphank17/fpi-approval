import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getSession, hasPerm } from "@/server/session";
import { exchangeCode } from "@/server/archive/drive";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Google sends the Super Admin back here; only the configured archive account (tom@eyewearvietnam.com) is accepted. */
export async function GET(req: NextRequest) {
  const back = (q: string) => {
    const res = NextResponse.redirect(new URL(`/admin/archive?${q}`, req.url));
    res.cookies.delete({ name: "fpi_gstate", path: "/api/google/oauth" });
    return res;
  };
  const s = await getSession();
  if (!s || !hasPerm(s, "admin.settings")) return NextResponse.redirect(new URL("/login", req.url));
  const sp = req.nextUrl.searchParams;
  const state = sp.get("state") ?? "";
  const cookie = req.cookies.get("fpi_gstate")?.value ?? "";
  if (!state || state.length !== cookie.length || !timingSafeEqual(Buffer.from(state), Buffer.from(cookie))) return back("error=state");
  if (sp.get("error")) return back(`error=${encodeURIComponent(sp.get("error")!.slice(0, 40))}`);
  const code = sp.get("code");
  if (!code) return back("error=no_code");
  try {
    const { refreshToken, email } = await exchangeCode(code);
    const admin = createAdminClient();
    const { data } = await admin.from("system_settings").select("value").eq("key", "archive_drive_account").maybeSingle();
    const wanted = String(data?.value ?? "").toLowerCase();
    if (!email || (wanted && email.toLowerCase() !== wanted)) return back(`error=wrong_account&got=${encodeURIComponent(email ?? "")}`);
    if (!refreshToken) return back("error=no_refresh_token");
    const { error } = await admin.from("drive_connection").upsert({ id: 1, account_email: email, refresh_token: refreshToken, root_folder_id: null,
      connected_at: new Date().toISOString(), connected_by: s.userId });
    if (error) return back("error=save");
    return back("connected=1");
  } catch (e) {
    console.error("[drive] oauth callback failed", e);
    return back("error=exchange");
  }
}
