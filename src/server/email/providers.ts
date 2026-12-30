import "server-only";
import { env } from "@/lib/env";

export type OutgoingEmail = { to: string; subject: string; html: string; text: string; idempotencyKey: string };
export type SendResult = { ok: true; messageId: string } | { ok: false; error: string };
export interface EmailProvider { name: "mock" | "resend" | "smtp"; send(m: OutgoingEmail): Promise<SendResult> }

const mock: EmailProvider = {
  name: "mock",
  async send(m) {
    // Development delivery: nothing leaves the server. The outbox row keeps the record.
    console.info(`[email:mock] to=${m.to} subject="${m.subject}"`);
    return { ok: true, messageId: `mock-${m.idempotencyKey.slice(0, 40)}` };
  },
};

function resend(): EmailProvider {
  return {
    name: "resend",
    async send(m) {
      const { Resend } = await import("resend");
      const client = new Resend(env().RESEND_API_KEY);
      const { data, error } = await client.emails.send({ from: env().EMAIL_FROM, to: m.to, subject: m.subject, html: m.html, text: m.text },
        { idempotencyKey: m.idempotencyKey.slice(0, 256) });
      return error ? { ok: false, error: `${error.name}: ${error.message}` } : { ok: true, messageId: data?.id ?? "" };
    },
  };
}

function smtp(): EmailProvider {
  return {
    name: "smtp",
    async send(m) {
      const nodemailer = await import("nodemailer");
      const e = env();
      const transport = nodemailer.createTransport({ host: e.SMTP_HOST, port: e.SMTP_PORT ?? 587, secure: e.SMTP_SECURE === "true",
        auth: e.SMTP_USER ? { user: e.SMTP_USER.trim(), pass: (e.SMTP_PASSWORD ?? "").replace(/\s+/g, "") } : undefined });
      // Gmail and most mailbox SMTP servers only send as the signed-in account: keep EMAIL_FROM's display name, use that address
      // Tom (2026-12-30): the sender shows the Đại Phát company name, not the old "FPI Approval System"
      const name = "Đại Phát - DP Approval";
      const from = e.SMTP_USER?.includes("@") ? `"${name}" <${e.SMTP_USER.trim()}>` : e.EMAIL_FROM;
      try {
        const info = await transport.sendMail({ from, to: m.to, subject: m.subject, html: m.html, text: m.text, headers: { "X-Idempotency-Key": m.idempotencyKey } });
        return { ok: true, messageId: info.messageId };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  };
}

/** Real providers are used only when explicitly configured with credentials; otherwise mock. */
export function getEmailProvider(): EmailProvider {
  const e = env();
  if (e.EMAIL_PROVIDER === "resend" && e.RESEND_API_KEY) return resend();
  if (e.EMAIL_PROVIDER === "smtp" && e.SMTP_HOST) return smtp();
  return mock;
}
