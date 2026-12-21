import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeFilename } from "@/lib/documents/sniff";
import { connectedDrive } from "@/server/archive/run";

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
  // Archived to Google Drive: the server fetches it from Drive, so access is still decided here (not by Drive sharing)
  const { data: arch } = await supabase.from("document_archives").select("drive_file_id").eq("version_id", versionId).maybeSingle();
  if (arch) {
    const { data: meta } = await supabase.from("document_versions").select("mime_type").eq("id", versionId).maybeSingle();
    try {
      const c = await connectedDrive();
      if (!c) return new NextResponse("Archive not connected", { status: 503 });
      const file = await c.drive.download(arch.drive_file_id as string);
      await supabase.rpc("log_document_download", { p_version: versionId }).then(() => undefined, () => undefined);
      const name = safeFilename(v.original_filename);
      return new NextResponse(file.body, { headers: {
        "Content-Type": (meta?.mime_type as string | undefined) ?? "application/octet-stream",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      } });
    } catch (e) {
      console.error("[drive] download failed", e);
      return new NextResponse("Archived file unavailable", { status: 502 });
    }
  }
  const { data, error } = await supabase.storage.from("request-documents")
    .createSignedUrl(v.storage_path, 60, inline ? undefined : { download: safeFilename(v.original_filename) });
  if (error || !data) return new NextResponse("Not found", { status: 404 });
  await supabase.rpc("log_document_download", { p_version: versionId }).then(() => undefined, () => undefined);
  return NextResponse.redirect(data.signedUrl, { headers: { "Cache-Control": "no-store" } });
}
