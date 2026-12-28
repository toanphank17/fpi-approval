import "server-only";
import { renderToBuffer } from "@react-pdf/renderer";
import QRCode from "qrcode";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getRequestBundle } from "@/server/request-bundle";
import { env } from "@/lib/env";
import { RequestPdf } from "@/server/pdf/document";

/** The request's form as printed (same layout as In / PDF), for the Drive archive. Reads with the given server client. */
export async function renderFormPdf(id: string, client: SupabaseClient): Promise<Uint8Array | null> {
  const b = await getRequestBundle(id, client);
  if (!b) return null;
  const { data: company } = await client.from("companies").select("name_vi, name_en, tax_code, address").eq("code", "DAI_PHAT").maybeSingle();
  const final = ["approved", "in_execution", "completed"].includes(b.req.status) && !!b.verificationToken && b.verificationToken.revision_no === b.req.current_revision;
  const verifyUrl = final ? `${env().APP_BASE_URL}/verify/${b.verificationToken!.token}` : null;
  const qrDataUrl = verifyUrl ? await QRCode.toDataURL(verifyUrl, { margin: 0, width: 160, errorCorrectionLevel: "M" }) : null;
  const buf = await renderToBuffer(<RequestPdf kind="form" ctx={{ b, company, printedBy: "DP Approval (lưu trữ)", printedAt: new Date(), qrDataUrl, verifyUrl, final }} />);
  return new Uint8Array(buf);
}
