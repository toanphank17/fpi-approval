/**
 * The week folder inside a month (Tom, 2026-12-28): weeks run Monday to Sunday, cut at the month's first and last day,
 * e.g. 2026-12-25 -> "Tuần 4 (21-12 đến 27-12)", 2026-12-30 -> "Tuần 5 (28-12 đến 31-12)".
 */
export function weekFolderName(ymd: string): string {
  const [y, m, d] = ymd.slice(0, 10).split("-").map(Number);
  const dow = (x: number) => (new Date(Date.UTC(y, m - 1, x)).getUTCDay() + 6) % 7; // Monday = 0
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const from = Math.max(1, d - dow(d));
  const to = Math.min(last, d + 6 - dow(d));
  const n = Math.floor((d + dow(1) - 1) / 7) + 1;
  const dm = (x: number) => `${String(x).padStart(2, "0")}-${String(m).padStart(2, "0")}`;
  return `Tuần ${n} (${dm(from)} đến ${dm(to)})`;
}

