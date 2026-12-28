import { describe, expect, it } from "vitest";
import { formatVnd, lineSubtotal, toBigIntVnd, vatAmount } from "@/lib/domain/money";
import { vndToEnglishWords, vndToVietnameseWords } from "@/lib/domain/vnd-words";
import { previewRoute, requiredQuotationCount } from "@/lib/domain/routing";

describe("money", () => {
  it("formats VND in both locales", () => {
    expect(formatVnd("50000000", "vi")).toBe("50.000.000 ₫");
    expect(formatVnd(49999999, "en")).toBe("VND 49,999,999");
  });
  it("rounds without floating point", () => {
    expect(lineSubtotal("3", "0.1").toString()).toBe("0");
    expect(lineSubtotal("1.5", "33333.33").toString()).toBe("50000");
    expect(lineSubtotal("0.001", "999999999.99").toString()).toBe("1000000");
    expect(vatAmount(BigInt(45454545), "10").toString()).toBe("4545455");
    expect(toBigIntVnd("12.5").toString()).toBe("13");
  });
});

describe("amount in words", () => {
  it("reads Vietnamese amounts", () => {
    expect(vndToVietnameseWords(50000000)).toBe("Năm mươi triệu đồng");
    expect(vndToVietnameseWords(49999999)).toBe("Bốn mươi chín triệu chín trăm chín mươi chín nghìn chín trăm chín mươi chín đồng");
    expect(vndToVietnameseWords(1005000)).toBe("Một triệu không trăm lẻ năm nghìn đồng");
    expect(vndToVietnameseWords(215)).toBe("Hai trăm mười lăm đồng");
    expect(vndToVietnameseWords(21)).toBe("Hai mươi mốt đồng");
    expect(vndToVietnameseWords(1000000000)).toBe("Một tỷ đồng");
  });
  it("reads English amounts", () => {
    expect(vndToEnglishWords(50000000)).toBe("Fifty million dong");
    expect(vndToEnglishWords(1250000)).toBe("One million two hundred fifty thousand dong");
  });
});

describe("routing preview (mirror of DB rules)", () => {
  it("special classifications always select Route S", () => {
    for (const c of ["steel", "carton", "subcontract_sewing"] as const) {
      expect(previewRoute(c, BigInt(1))).toBe("S");
      expect(previewRoute(c, BigInt(900_000_000))).toBe("S");
    }
  });
  it("routine below 50M is A, exactly 50M is B", () => {
    expect(previewRoute("other", BigInt(49_999_999))).toBe("A");
    expect(previewRoute("other", BigInt(50_000_000))).toBe("B");
  });
  it("quotation count threshold", () => {
    expect(requiredQuotationCount(BigInt(49_999_999))).toBe(2);
    expect(requiredQuotationCount(BigInt(50_000_000))).toBe(3);
  });
});

import { weekFolderName } from "@/lib/archive-week";
describe("Drive archive week folders (Mon-Sun, cut at month edges)", () => {
  it("names weeks with their dates", () => {
    expect(weekFolderName("2026-12-25")).toBe("Tuần 4 (21-12 đến 27-12)");
    expect(weekFolderName("2026-12-30")).toBe("Tuần 5 (28-12 đến 31-12)");
    expect(weekFolderName("2026-12-01")).toBe("Tuần 1 (01-12 đến 06-12)");
    expect(weekFolderName("2026-12-07")).toBe("Tuần 2 (07-12 đến 13-12)");
    expect(weekFolderName("2027-02-01")).toBe("Tuần 1 (01-02 đến 07-02)");
  });
});
