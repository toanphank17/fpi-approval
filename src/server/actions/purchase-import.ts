"use server";
import { z } from "zod";
import type { ActionResult } from "@/lib/errors";
import { applyPurchaseImport, readExcel, suggestNo, type ImportPreview } from "@/server/import/purchase-import";

/** Reads the file only, to pre-fill the "create ĐNMH" form (title, classification, number suggestion). */
export async function previewPurchaseExcelAction(formData: FormData): Promise<ActionResult<ImportPreview>> {
  const r = await readExcel(formData);
  if ("error" in r) return { ok: false, error: { code: r.error } };
  const no = await suggestNo(r.parsed.classification);
  const itemsTotal = r.parsed.items.reduce((a, i) => a + Number(i.quantity || 0) * Number(i.unit_price || 0), 0);
  return { ok: true, data: { ...r.parsed, suggestedNo: no, itemsTotal: String(Math.round(itemsTotal)) } };
}

/** "Điền từ file Excel" on a draft ĐNMH. */
export async function importPurchaseExcelAction(requestId: string, formData: FormData): Promise<ActionResult<{ warnings: string[]; requestNo: string | null }>> {
  if (!z.string().uuid().safeParse(requestId).success) return { ok: false, error: { code: "NOT_FOUND" } };
  const r = await readExcel(formData);
  if ("error" in r) return { ok: false, error: { code: r.error } };
  return applyPurchaseImport(requestId, r.parsed, { name: r.file.name, bytes: r.bytes });
}

