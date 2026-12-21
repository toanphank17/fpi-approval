"use server";
import { revalidatePath } from "next/cache";
import { requirePerm } from "@/server/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { runArchive } from "@/server/archive/run";

/** Admin > Drive archive: move the files that are due now instead of waiting for the daily run. */
export async function runArchiveNowAction() {
  await requirePerm("admin.settings");
  const r = await runArchive(40);
  revalidatePath("/admin/archive");
  return r;
}

/** Forget the connected Google account. Files already on Drive stay there; the system can no longer open them. */
export async function disconnectDriveAction() {
  await requirePerm("admin.settings");
  await createAdminClient().from("drive_connection").delete().eq("id", 1);
  revalidatePath("/admin/archive");
}
