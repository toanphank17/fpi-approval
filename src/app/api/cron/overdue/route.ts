import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/cron-auth";
import { enqueueCfoWeeklyDigest, enqueueOverdue, processEmailBatch } from "@/server/email/worker";
import { runScheduledArchive } from "@/server/archive/run";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  if (!isAuthorizedCron(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const enqueued = await enqueueOverdue();
  const digest = await enqueueCfoWeeklyDigest().catch((e) => ({ error: String(e) }));
  const sent = await processEmailBatch(25).catch((e) => ({ error: String(e) }));
  // every 2 weeks: move files of requests finished more than a week ago to the connected Google Drive
  const archive = await runScheduledArchive().catch((e) => ({ error: String(e) }));
  return NextResponse.json({ enqueued, digest, sent, archive });
}
