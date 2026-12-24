import { renderToBuffer } from "@react-pdf/renderer";
import QRCode from "qrcode";
import { NextResponse } from "next/server";
import { getSession } from "@/server/session";
import { getRequestBundle } from "@/server/request-bundle";
import { createClient } from "@/lib/supabase/server";
import { env } from "@/lib/env";
import { RequestPdf, type PdfKind } from "@/server/pdf/document";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const KINDS: PdfKind[] = ["form", "comparison", "history", "package"];

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const kind = (new URL(req.url).searchParams.get("kind") ?? "form") as PdfKind;
  if (!KINDS.includes(kind)) return NextResponse.json({ error: "bad kind" }, { status: 400 });
  const b = await getRequestBundle(id); // RLS: returns null when the user may not view the request
  if (!b) return NextResponse.json({ error: "not found" }, { status: 404 });
  const supabase = await createClient();
  // every ĐNMH / ĐNTT form is headed with Đại Phát (Tom, 2026-12-24), also when filed under FPI
  const { data: company } = await supabase.from("companies").select("name_vi, name_en, tax_code, address").eq("code", "DAI_PHAT").maybeSingle();
  const final = ["approved", "in_execution", "completed"].includes(b.req.status) && !!b.verificationToken && b.verificationToken.revision_no === b.req.current_revision;
  const verifyUrl = final ? `${env().APP_BASE_URL}/verify/${b.verificationToken!.token}` : null;
  const qrDataUrl = verifyUrl ? await QRCode.toDataURL(verifyUrl, { margin: 0, width: 160, errorCorrectionLevel: "M" }) : null;
  const buf = await renderToBuffer(<RequestPdf kind={kind} ctx={{ b, company, printedBy: session.fullName, printedAt: new Date(), qrDataUrl, verifyUrl, final }} />);
  await supabase.rpc("log_pdf_export", { p_request: id, p_kind: kind }).then(() => undefined, () => undefined);
  const filename = `${b.req.request_no.replace(/[^\w.-]+/g, "_")}_${kind}.pdf`;
  return new NextResponse(new Uint8Array(buf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${filename}"`, "Cache-Control": "private, no-store", "X-FPI-Document-State": final ? "final" : "not-final" } });
}
