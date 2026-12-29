import ExcelJS from "exceljs";

/**
 * Reads the company's ĐNMH Excel form (sheet "ĐNMH", Tom 2026-12-29) into the fields of the web form.
 * Labels are found by their text, not by fixed cell addresses, because the item table grows with the number of rows.
 */
export type ImportedPurchase = {
  requestNo: string | null;
  requesterName: string;
  purpose: string;
  requiredDeliveryDate: string;
  deliveryLocation: string;
  classification: "steel" | "carton" | "subcontract_sewing" | "other" | null;
  items: { item_code: string; item_name: string; specification: string; unit: string; quantity: string; unit_price: string }[];
  quotes: { supplier_name: string; total: string; delivery: string; note: string }[];
  selected: number | null;
  reason: string;
  warnings: string[];
};

const norm = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

function cellValue(v: ExcelJS.CellValue, wb?: ExcelJS.Workbook, depth = 0): unknown {
  if (v === null || v === undefined) return null;
  if (typeof v === "object") {
    // exceljs reports a missing formula result as an Invalid Date
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
    if ("formula" in v || "sharedFormula" in v) {
      const f = v as { formula?: string; result?: ExcelJS.CellValue };
      const res = f.result === undefined || f.result === null ? null : cellValue(f.result, wb, depth + 1);
      if (res !== null && res !== "") return res;
      // the file did not keep the computed text (seen with string results): follow a plain reference to another sheet,
      // e.g. =IF('So sánh báo giá'!F13<>"", 'So sánh báo giá'!F13, "")
      const m = f.formula?.match(/'([^']+)'!\$?([A-Z]{1,3})\$?(\d+)/);
      if (!m || !wb || depth > 3) return null;
      const target = wb.getWorksheet(m[1])?.getCell(`${m[2]}${m[3]}`);
      const val = target ? cellValue(target.value, wb, depth + 1) : null;
      if (val === null || val === "") return null;
      const prefix = f.formula?.match(/"([^"]+)"\s*&\s*'/)?.[1];
      return prefix ? `${prefix}${String(val)}` : val;
    }
    if ("result" in v) return cellValue((v as { result: ExcelJS.CellValue }).result, wb, depth + 1);
    if ("richText" in v) return (v as ExcelJS.CellRichTextValue).richText.map((r) => r.text).join("");
    if ("text" in v) return (v as { text: string }).text;
    return null;
  }
  return v;
}
const asText = (v: unknown) => (v === null || v === undefined ? "" : v instanceof Date ? (Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10)) : String(v)).trim();
/** Whole VND (Excel leaves float noise such as 16170.000000000002). */
const asMoney = (v: unknown) => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? String(Math.round(n)) : "";
};
const asQty = (v: unknown) => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/,/g, "."));
  return Number.isFinite(n) && n > 0 ? String(Math.round(n * 1000) / 1000) : "";
};
function asDate(v: unknown): string {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return new Date(v.getTime() + 12 * 3600_000).toISOString().slice(0, 10); // Excel dates are local midnight
  const m = asText(v).match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
}

const CLASS: Record<string, ImportedPurchase["classification"]> = { "thép": "steel", "thùng": "carton", "may gia công": "subcontract_sewing", "khác": "other" };

/** A blank template has the next label ("Bộ phận / Department:") beside the requester label: that is not a name. */
function personName(s: string): string {
  const v = s.replace(/\s+/g, " ").trim();
  return !v || /[:/]/.test(v) ? "" : v.slice(0, 120);
}

export async function parsePurchaseExcel(data: ArrayBuffer): Promise<ImportedPurchase> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(data);
  const ws = wb.worksheets.find((w) => norm(w.name) === "đnmh" || norm(w.name) === "dnmh")
    ?? wb.worksheets.find((w) => { let hit = false; w.eachRow((r) => r.eachCell((c) => { if (norm(asText(cellValue(c.value, wb))).includes("đề nghị mua hàng")) hit = true; })); return hit; });
  if (!ws) throw new Error("NO_PURCHASE_SHEET");

  const rows: { n: number; cells: { col: number; text: string; raw: unknown }[] }[] = [];
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    const cells: { col: number; text: string; raw: unknown }[] = [];
    row.eachCell({ includeEmpty: true }, (c, col) => {
      if (c.isMerged && c.master.address !== c.address) return; // only the top-left cell of a merged range holds the value
      const raw = cellValue(c.value, wb);
      const text = asText(raw);
      if (text) cells.push({ col, text, raw });
    });
    if (cells.length) rows.push({ n, cells });
  });
  const startsWith = (text: string, label: string) => norm(text).startsWith(norm(label));
  /** value of the first non-empty cell to the right of a label, on the label's row */
  const after = (label: string, from = 0, to = Infinity) => {
    for (const r of rows) {
      if (r.n < from || r.n > to) continue;
      const i = r.cells.findIndex((c) => startsWith(c.text, label));
      if (i >= 0 && r.cells[i + 1]) return r.cells[i + 1].raw;
    }
    return null;
  };
  const findRow = (label: string, from = 0) => rows.find((r) => r.n >= from && r.cells.some((c) => startsWith(c.text, label)));

  const warnings: string[] = [];
  // ---- section 2: items, between the header row ("STT") and the total row
  const head = rows.find((r) => r.cells.some((c) => startsWith(c.text, "stt")) && r.cells.some((c) => startsWith(c.text, "đơn giá")));
  const items: ImportedPurchase["items"] = [];
  let quoteFrom = 0;
  if (head) {
    const colOf = (label: string) => head.cells.find((c) => startsWith(c.text, label))?.col;
    const cCode = colOf("mã hàng"), cName = colOf("tên hàng"), cUnit = colOf("đvt"), cQty = colOf("số lượng"), cPrice = colOf("đơn giá"), cAmount = colOf("thành tiền");
    if (!cName || !cQty || !cPrice) warnings.push("ITEM_COLUMNS_NOT_FOUND");
    for (const r of rows.filter((x) => x.n > head.n)) {
      const get = (col?: number) => (col ? r.cells.find((c) => c.col === col) : undefined);
      if (r.cells.some((c) => startsWith(c.text, "tổng cộng") || startsWith(c.text, "3."))) { quoteFrom = r.n; break; }
      const name = get(cName)?.text ?? "";
      if (!name) continue;
      const [code, ...more] = (get(cCode)?.text ?? "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const qtyV = asQty(get(cQty)?.raw), priceV = asMoney(get(cPrice)?.raw);
      if (!qtyV || !priceV) warnings.push(`ITEM_INCOMPLETE:${items.length + 1}`);
      // cross-check with the row's own amount, so a shifted column is caught instead of silently imported
      const amt = Number(asMoney(get(cAmount)?.raw) || 0);
      if (amt && qtyV && priceV && Math.abs(Number(qtyV) * Number(priceV) - amt) > Math.max(1, amt * 0.001)) warnings.push(`ITEM_AMOUNT_MISMATCH:${items.length + 1}`);
      items.push({
        item_code: (code ?? "").slice(0, 50), item_name: name.replace(/\s+/g, " ").slice(0, 300),
        specification: more.join(" · ").slice(0, 500), unit: (get(cUnit)?.text ?? "").slice(0, 30) || "Cái",
        quantity: qtyV, unit_price: priceV,
      });
    }
  } else warnings.push("NO_ITEMS");

  // ---- section 3: quotation comparison (supplier columns found from the "Nhà cung cấp 1/2/3" header)
  const qHead = rows.find((r) => r.n >= quoteFrom && r.cells.filter((c) => startsWith(c.text, "nhà cung cấp")).length >= 2);
  const quotes: ImportedPurchase["quotes"] = [];
  if (qHead) {
    const cols = qHead.cells.filter((c) => startsWith(c.text, "nhà cung cấp")).map((c) => c.col);
    const line = (label: string) => { const r = findRow(label, qHead.n); return (col: number) => r?.cells.find((c) => c.col === col); };
    const name = line("tên nhà cung cấp"), total = line("tổng thanh toán"), delivery = line("ngày dự kiến giao"), note = line("ghi chú");
    for (const col of cols) {
      const supplier = name(col)?.text ?? "";
      if (!supplier) continue;
      quotes.push({ supplier_name: supplier.slice(0, 200), total: asMoney(total(col)?.raw), delivery: (delivery(col)?.text ?? "").slice(0, 200), note: (note(col)?.text ?? "").slice(0, 1000) });
    }
  }
  const rec = asText(after("nhà cung cấp đề xuất", quoteFrom));
  const recNo = rec.match(/(\d)/)?.[1];
  const selected = recNo && quotes[Number(recNo) - 1] ? Number(recNo) - 1 : null;

  if (selected === null && quotes.length) warnings.push("NO_RECOMMENDED_SUPPLIER");
  const itemsTotal = items.reduce((a, i) => a + Number(i.quantity || 0) * Number(i.unit_price || 0), 0);
  const chosen = selected !== null ? Number(quotes[selected].total || 0) : 0;
  if (chosen && Math.abs(chosen - itemsTotal) > Math.max(1000, chosen * 0.001)) warnings.push("TOTAL_MISMATCH");
  const cls = asText(after("phân loại hàng hóa", quoteFrom));
  const classification = CLASS[norm(cls)] ?? null;
  if (!classification) warnings.push("UNKNOWN_CLASSIFICATION");

  return {
    requestNo: asText(after("số đnmh")) || null,
    // only the header block: the sign-off section further down also has a "Người đề nghị" column
    requesterName: head ? personName(asText(after("người đề nghị", 0, head.n - 1))) : "",
    purpose: asText(after("lý do mua")).slice(0, 2000),
    requiredDeliveryDate: asDate(after("ngày cần có hàng")),
    deliveryLocation: asText(after("địa điểm nhận hàng")).slice(0, 300),
    classification, items, quotes, selected,
    reason: asText(after("lý do lựa chọn", quoteFrom)).slice(0, 1000),
    warnings,
  };
}
