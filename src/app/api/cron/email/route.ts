import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/cron-auth";
import { processEmailBatch } from "@/server/email/worker";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isAuthorizedCron(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const total = { claimed: 0, sent: 0, failed: 0, suppressed: 0, provider: "" };
  for (let i = 0; i < 4; i++) {
    const r = await processEmailBatch(25);
    total.claimed += r.claimed; total.sent += r.sent; total.failed += r.failed; total.suppressed += r.suppressed; total.provider = r.provider;
    if (r.claimed < 25) break;
  }
  return NextResponse.json(total);
}
