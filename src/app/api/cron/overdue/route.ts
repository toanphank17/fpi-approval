import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/cron-auth";
import { enqueueOverdue } from "@/server/email/worker";
import { runArchive } from "@/server/archive/run";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  if (!isAuthorizedCron(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const enqueued = await enqueueOverdue();
  // daily: move files of requests finished more than a week ago to the connected Google Drive
  const archive = await runArchive(40).catch((e) => ({ error: String(e) }));
  return NextResponse.json({ enqueued, archive });
}
