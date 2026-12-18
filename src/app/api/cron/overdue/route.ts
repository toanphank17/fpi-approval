import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/cron-auth";
import { enqueueOverdue } from "@/server/email/worker";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!isAuthorizedCron(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ enqueued: await enqueueOverdue() });
}
