/**
 * VND money helpers. Amounts travel as strings or bigint-safe integers (PostgreSQL numeric is returned as a
 * string or number by PostgREST). All arithmetic for approval decisions happens in the database; these helpers
 * are for display and client-side previews only, using BigInt to avoid floating point.
 */
export type Locale = "vi" | "en";

export function toBigIntVnd(value: string | number | bigint | null | undefined): bigint {
  if (value === null || value === undefined || value === "") return BigInt(0);
  if (typeof value === "bigint") return value;
  const s = String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`Invalid VND amount: ${s}`);
  const [intPart, frac = ""] = s.split(".");
  let n = BigInt(intPart);
  // round half away from zero on the first decimal (VND has no minor unit)
  if (frac.length > 0 && Number(frac[0]) >= 5) n += intPart.startsWith("-") ? BigInt(-1) : BigInt(1);
  return n;
}

export function formatVnd(value: string | number | bigint | null | undefined, locale: Locale = "vi", withUnit = true): string {
  const n = toBigIntVnd(value);
  const neg = n < BigInt(0);
  const digits = (neg ? -n : n).toString();
  const sep = locale === "vi" ? "." : ",";
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  const out = (neg ? "-" : "") + grouped;
  return withUnit ? (locale === "vi" ? `${out} ₫` : `VND ${out}`) : out;
}

/** Multiply quantity (up to 3 decimals) by unit price (up to 2 decimals) and round to whole VND, half away from zero. */
export function lineSubtotal(quantity: string | number, unitPrice: string | number): bigint {
  const q = scaled(String(quantity), 3);
  const p = scaled(String(unitPrice), 2);
  const product = q * p; // scale 10^5
  return roundScaled(product, BigInt(100000));
}

/** VAT = round(base * rate / 100). rate may have 2 decimals. */
export function vatAmount(base: bigint, ratePercent: string | number): bigint {
  const r = scaled(String(ratePercent), 2); // scale 100
  return roundScaled(base * r, BigInt(10000));
}

function scaled(s: string, decimals: number): bigint {
  const t = s.trim() === "" ? "0" : s.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error(`Invalid number: ${s}`);
  const [i, f = ""] = t.split(".");
  const frac = (f + "0".repeat(decimals)).slice(0, decimals);
  return BigInt(i + frac);
}

function roundScaled(v: bigint, scale: bigint): bigint {
  const q = v / scale;
  const rem = v % scale;
  return rem * BigInt(2) >= scale ? q + BigInt(1) : q;
}
