import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { EmailOtpType } from "@supabase/supabase-js";

/** Handles sign-up confirmation, invitation and password-recovery links from Supabase Auth e-mails. */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;
  const code = url.searchParams.get("code");
  const supabase = await createClient();
  let ok = false;
  if (tokenHash && type) ok = !(await supabase.auth.verifyOtp({ type, token_hash: tokenHash })).error;
  else if (code) ok = !(await supabase.auth.exchangeCodeForSession(code)).error;
  // `next` is only honoured as a same-site relative path (no open redirect)
  const next = url.searchParams.get("next");
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/auth/set-password";
  const dest = type === "recovery" || type === "invite" ? "/auth/set-password" : safeNext;
  // Supabase only appends `code` after it has verified the e-mail link. When the code cannot be exchanged here
  // (link opened in another browser or device than the one that signed up), the address is still confirmed.
  const fallback = code && !tokenHash && safeNext !== "/auth/set-password" && !url.searchParams.get("error") ? "/login?verified=1" : "/login?error=link";
  return NextResponse.redirect(new URL(ok ? dest : fallback, url.origin));
}
