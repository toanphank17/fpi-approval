import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getSession, hasPerm } from "@/server/session";
import { authUrl, googleConfigured } from "@/server/archive/drive";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Admin > Drive archive > "Connect": sends the Super Admin to Google to allow the app to keep files in that Drive. */
export async function GET(req: NextRequest) {
  const s = await getSession();
  if (!s || !hasPerm(s, "admin.settings")) return NextResponse.redirect(new URL("/login", req.url));
  if (!googleConfigured()) return NextResponse.redirect(new URL("/admin/archive?error=not_configured", req.url));
  const { data } = await createAdminClient().from("system_settings").select("value").eq("key", "archive_drive_account").maybeSingle();
  const state = randomBytes(24).toString("hex");
  const res = NextResponse.redirect(authUrl(state, (data?.value as string | undefined) ?? undefined));
  res.cookies.set("fpi_gstate", state, { httpOnly: true, secure: true, sameSite: "lax", path: "/api/google/oauth", maxAge: 600 });
  return res;
}
