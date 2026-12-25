import { expect, type Page } from "@playwright/test";
import { Client } from "pg";

export const PASSWORD = "Demo@123456";
const DB_URL = process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

export async function signIn(page: Page, user: string, next?: string) {
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  await page.getByLabel(/Email/i).fill(`${user}@fpi-demo.test`);
  await page.getByLabel(/Mật khẩu|Password/i).fill(PASSWORD);
  await page.getByRole("button", { name: /Đăng nhập|Sign in/ }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

export async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const c = new Client({ connectionString: DB_URL });
  await c.connect();
  try { return (await c.query(text, params)).rows as T[]; } finally { await c.end(); }
}

type ReqRow = { id: string; status: string; current_revision: number };

// Against a deployed site there is no direct DB access: read through Supabase REST (RLS applies),
// signed in as the auditor (views every submitted request) or, for private drafts, the demo requester.
async function requestByNoRest(no: string): Promise<ReqRow | undefined> {
  const url = process.env.E2E_SUPABASE_URL!;
  const key = process.env.E2E_SUPABASE_ANON_KEY!;
  for (const user of ["auditor", "requester"]) {
    const auth = await fetch(`${url}/auth/v1/token?grant_type=password`, {
      method: "POST", headers: { apikey: key, "content-type": "application/json" },
      body: JSON.stringify({ email: `${user}@fpi-demo.test`, password: PASSWORD }),
    }).then((r) => r.json());
    const rows = (await fetch(`${url}/rest/v1/requests?select=id,status,current_revision&request_no=eq.${encodeURIComponent(no)}`, {
      headers: { apikey: key, authorization: `Bearer ${auth.access_token}` },
    }).then((r) => r.json())) as ReqRow[];
    if (rows.length) return rows[0];
  }
  return undefined;
}

export async function requestByNo(no: string) {
  if (process.env.E2E_SUPABASE_URL) return (await requestByNoRest(no))!;
  const [r] = await sql<ReqRow>("select id, status, current_revision from requests where request_no = $1", [no]);
  return r;
}

/** Request numbers carry the seeding date (yy/mm/dd, Vietnam time); the seed is loaded on the day of the test run. */
export const SEED_DAY = process.env.E2E_SEED_DAY ?? (() => {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Ho_Chi_Minh", year: "2-digit", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return `${g("year")}/${g("month")}/${g("day")}`;
})();

/** Purchase requests are numbered DNMH_YYMMDD_<category>_NNN (typed by the requester; the seed takes the next free number). */
export const SEED_YMD = SEED_DAY.replaceAll("/", "");
export const PR_NO = (cat: "THEP" | "THUNG" | "MAY" | "KHAC", n: number) => `DNMH_${SEED_YMD}_${cat}_${String(n).padStart(3, "0")}`;
