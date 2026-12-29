import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { parsePurchaseExcel } from "@/lib/import/purchase-excel";

/** A small ĐNMH sheet laid out like the company form, with a longer item table so every label sits lower than in the template. */
async function makeForm(opts: { badAmountRow?: boolean; noRecommended?: boolean } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Hướng dẫn điền phiếu").getCell("A1").value = "Số ĐNMH ở ô J8"; // must not be read as data
  const ws = wb.addWorksheet("ĐNMH");
  ws.getCell("A4").value = "PHIẾU ĐỀ NGHỊ MUA HÀNG HÓA DỊCH VỤ";
  ws.getCell("A8").value = "Ngày đề nghị:\nRequest date"; ws.getCell("D8").value = new Date(Date.UTC(2026, 11, 28));
  ws.getCell("G8").value = "Số ĐNMH:\nRequest No.:"; ws.getCell("J8").value = "ĐNMH_261228_02";
  ws.getCell("A10").value = "Ngày cần có hàng:\nRequired delivery date"; ws.getCell("D10").value = new Date(Date.UTC(2027, 0, 2));
  ws.getCell("G10").value = "Địa điểm nhận hàng:\nDelivery location"; ws.getCell("J10").value = "Nhà máy Đại Phát";
  ws.getCell("A11").value = "Lý do mua / Reason for purchase:"; ws.getCell("D11").value = "Mua thùng carton tháng 1";
  const head = ["STT/ No", "Mã hàng hóa vật tư\nMaterial Code", "", "Tên hàng hóa vật tư dịch vụ", "", "", "", "ĐVT \nUnit", "Số lượng\nQuantity", "Đơn giá\nUnit price", "Thành tiền\nAmount"];
  head.forEach((h, i) => { if (h) ws.getCell(14, i + 1).value = h; });
  const lines = [["A-1\nPO: X-1", "Thùng ngoài", "Pcs", 273, 16170.000000000002], ["B-2", "Thùng trong", "Pcs", 545, 11880], ["C-3", "Băng keo", "Cuộn", 10, 25000]] as const;
  lines.forEach(([code, name, unit, q, p], i) => {
    const r = 15 + i;
    ws.getCell(r, 1).value = i + 1; ws.getCell(r, 2).value = code; ws.getCell(r, 4).value = name; ws.getCell(r, 8).value = unit;
    ws.getCell(r, 9).value = q; ws.getCell(r, 10).value = p;
    ws.getCell(r, 11).value = { formula: `ROUND(I${r}*J${r},2)`, result: opts.badAmountRow && i === 1 ? 1 : Math.round(q * p) } as ExcelJS.CellFormulaValue;
  });
  ws.getCell("B20").value = "Tổng cộng\nTotal";
  const total = lines.reduce((a, [, , , q, p]) => a + Math.round(q * p), 0);
  ws.getCell("A22").value = "3. So sánh báo giá / Quotation comparison";
  ws.getCell("A23").value = "Tiêu chí / Criteria"; ws.getCell("D23").value = "Nhà cung cấp 1\nSupplier 1"; ws.getCell("G23").value = "Nhà cung cấp 2\nSupplier 2"; ws.getCell("J23").value = "Nhà cung cấp 3\nSupplier 3";
  ws.getCell("A24").value = "Tên nhà cung cấp\nSupplier name"; ws.getCell("D24").value = "PMC"; ws.getCell("G24").value = "Ngọc Việt";
  ws.getCell("A25").value = "Tổng thanh toán (VND)\nTotal payable"; ws.getCell("D25").value = total; ws.getCell("G25").value = total + 1_000_000;
  ws.getCell("A26").value = "Ngày dự kiến giao"; ws.getCell("D26").value = "7~8 ngày"; ws.getCell("G26").value = "5~7 ngày";
  ws.getCell("A27").value = "Ghi chú\nNote"; ws.getCell("D27").value = "TT: Công nợ 30 ngày";
  ws.getCell("A29").value = "Nhà cung cấp đề xuất\nRecommended supplier"; if (!opts.noRecommended) ws.getCell("D29").value = "Nhà cung cấp 2 Supplier 2";
  ws.getCell("A30").value = "Lý do lựa chọn / Reason for selection"; ws.getCell("D30").value = "Giao nhanh hơn";
  ws.getCell("A32").value = "Phân loại hàng hóa dịch vụ\nClassification"; ws.getCell("D32").value = "Thùng";
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}

describe("ĐNMH Excel import (labels, not fixed cells)", () => {
  it("reads every field from its label", async () => {
    const r = await parsePurchaseExcel(await makeForm());
    expect(r.requestNo).toBe("ĐNMH_261228_02");
    expect(r.purpose).toBe("Mua thùng carton tháng 1");
    expect(r.requiredDeliveryDate).toBe("2027-01-02");
    expect(r.deliveryLocation).toBe("Nhà máy Đại Phát");
    expect(r.classification).toBe("carton");
    expect(r.items).toEqual([
      { item_code: "A-1", item_name: "Thùng ngoài", specification: "PO: X-1", unit: "Pcs", quantity: "273", unit_price: "16170" },
      { item_code: "B-2", item_name: "Thùng trong", specification: "", unit: "Pcs", quantity: "545", unit_price: "11880" },
      { item_code: "C-3", item_name: "Băng keo", specification: "", unit: "Cuộn", quantity: "10", unit_price: "25000" },
    ]);
    expect(r.quotes.map((q) => q.supplier_name)).toEqual(["PMC", "Ngọc Việt"]);
    expect(r.quotes[0]).toMatchObject({ delivery: "7~8 ngày", note: "TT: Công nợ 30 ngày" });
    expect(r.selected).toBe(1);
    expect(r.reason).toBe("Giao nhanh hơn");
    expect(r.warnings).toEqual(["TOTAL_MISMATCH"]); // supplier 2 quoted 1M more than the item lines add up to
  });
  it("flags what does not add up instead of guessing", async () => {
    const r = await parsePurchaseExcel(await makeForm({ badAmountRow: true, noRecommended: true }));
    expect(r.selected).toBeNull();
    expect(r.warnings).toEqual(expect.arrayContaining(["ITEM_AMOUNT_MISMATCH:2", "NO_RECOMMENDED_SUPPLIER"]));
  });
});
