import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeFilename } from "@/lib/documents/sniff";

/**
 * Secure download: the version row is read with the user's session (RLS decides access), and the signed URL is
 * created with the user's session too (storage RLS checks again). URLs expire after 60 seconds.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ versionId: string }> }) {
  const { versionId } = await params;
  if (!/^[0-9a-f-]{36}$/.test(versionId)) return new NextResponse("Not found", { status: 404 });
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.redirect(new URL(`/login`, request.url));
  const { data: v } = await supabase.from("document_versions").select("id, storage_path, original_filename, status, request_id")
    .eq("id", versionId).in("status", ["active", "superseded"]).maybeSingle();
  if (!v) return new NextResponse("Not found", { status: 404 });
  const inline = request.nextUrl.searchParams.get("inline") === "1";
  const { data, error } = await supabase.storage.from("request-documents")
    .createSignedUrl(v.storage_path, 60, inline ? undefined : { download: safeFilename(v.original_filename) });
  if (error || !data) return new NextResponse("Not found", { status: 404 });
  await supabase.rpc("log_document_download", { p_version: versionId }).then(() => undefined, () => undefined);
  return NextResponse.redirect(data.signedUrl, { headers: { "Cache-Control": "no-store" } });
}
