/** Convert a whole VND amount to Vietnamese words, e.g. 1.250.000 -> "Một triệu hai trăm năm mươi nghìn đồng". */
const DIGITS = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
const UNITS = ["", " nghìn", " triệu", " tỷ", " nghìn tỷ", " triệu tỷ", " tỷ tỷ"];

function readTriple(n: number, full: boolean): string {
  const h = Math.floor(n / 100);
  const t = Math.floor((n % 100) / 10);
  const u = n % 10;
  const parts: string[] = [];
  if (full || h > 0) parts.push(`${DIGITS[h]} trăm`);
  if (t > 1) {
    parts.push(`${DIGITS[t]} mươi`);
    if (u === 1) parts.push("mốt");
    else if (u === 4) parts.push("tư");
    else if (u === 5) parts.push("lăm");
    else if (u > 0) parts.push(DIGITS[u]);
  } else if (t === 1) {
    parts.push("mười");
    if (u === 5) parts.push("lăm");
    else if (u > 0) parts.push(DIGITS[u]);
  } else if (u > 0) {
    if (full || h > 0) parts.push("lẻ");
    parts.push(DIGITS[u]);
  }
  return parts.join(" ");
}

export function vndToVietnameseWords(amount: bigint | number | string): string {
  let n = BigInt(amount);
  if (n < BigInt(0)) return "Âm " + vndToVietnameseWords(-n).toLowerCase();
  if (n === BigInt(0)) return "Không đồng";
  const groups: number[] = [];
  while (n > BigInt(0)) {
    groups.push(Number(n % BigInt(1000)));
    n = n / BigInt(1000);
  }
  const words: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g === 0) continue;
    const full = i < groups.length - 1;
    words.push(readTriple(g, full) + UNITS[i]);
  }
  const s = words.join(" ").replace(/\s+/g, " ").trim() + " đồng";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const EN_ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
  "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const EN_UNITS = ["", " thousand", " million", " billion", " trillion", " quadrillion"];

function enTriple(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts: string[] = [];
  if (h) parts.push(`${EN_ONES[h]} hundred`);
  if (r) parts.push(r < 20 ? EN_ONES[r] : EN_TENS[Math.floor(r / 10)] + (r % 10 ? "-" + EN_ONES[r % 10] : ""));
  return parts.join(" ");
}

export function vndToEnglishWords(amount: bigint | number | string): string {
  let n = BigInt(amount);
  if (n === BigInt(0)) return "Zero dong";
  const groups: number[] = [];
  while (n > BigInt(0)) {
    groups.push(Number(n % BigInt(1000)));
    n = n / BigInt(1000);
  }
  const words: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) if (groups[i]) words.push(enTriple(groups[i]) + EN_UNITS[i]);
  const s = words.join(" ") + " dong";
  return s.charAt(0).toUpperCase() + s.slice(1);
}
