import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { renderEmail, type EmailPayload } from "./templates";
import { getEmailProvider } from "./providers";

const DEMO_DOMAIN = /@fpi-demo\.test$/i;

type OutboxRow = { id: string; recipient_email: string; locale: "vi" | "en"; event_type: string; payload: EmailPayload & { is_demo_recipient?: boolean }; idempotency_key: string };

/** Processes one batch of the email outbox. Safe to run concurrently (rows are claimed with SKIP LOCKED). */
export async function processEmailBatch(limit = 25) {
  const admin = createAdminClient();
  const provider = getEmailProvider();
  const { data, error } = await admin.rpc("claim_email_batch", { p_limit: limit });
  if (error) throw new Error(`claim_email_batch: ${error.message}`);
  const rows = (data ?? []) as OutboxRow[];
  const result = { claimed: rows.length, sent: 0, failed: 0, suppressed: 0, provider: provider.name };
  for (const row of rows) {
    // Seed/demo accounts must never receive real email.
    if (provider.name !== "mock" && (row.payload.is_demo_recipient || DEMO_DOMAIN.test(row.recipient_email))) {
      await admin.rpc("complete_email", { p_id: row.id, p_ok: false, p_provider: provider.name, p_message_id: null, p_error: "demo recipient suppressed", p_suppressed: true });
      result.suppressed++;
      continue;
    }
    const mail = renderEmail(row.event_type, row.payload, row.locale, env().APP_BASE_URL);
    const r = await provider.send({ to: row.recipient_email, ...mail, idempotencyKey: row.idempotency_key });
    await admin.rpc("complete_email", { p_id: row.id, p_ok: r.ok, p_provider: provider.name, p_message_id: r.ok ? r.messageId : null, p_error: r.ok ? null : r.error, p_suppressed: false });
    if (r.ok) result.sent++; else result.failed++;
  }
  return result;
}

export async function enqueueOverdue() {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("enqueue_overdue_notifications");
  if (error) throw new Error(`enqueue_overdue_notifications: ${error.message}`);
  return data as number;
}

/** Monday morning (Asia/Bangkok): the weekly route A/B purchase summary for the CFO. Idempotent per ISO week. */
export async function enqueueCfoWeeklyDigest(force = false) {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Bangkok", weekday: "short" }).format(new Date());
  if (!force && day !== "Mon") return 0;
  const { data, error } = await createAdminClient().rpc("enqueue_cfo_weekly_digest");
  if (error) throw new Error(`enqueue_cfo_weekly_digest: ${error.message}`);
  return data as number;
}
