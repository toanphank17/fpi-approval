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

export async function requestByNo(no: string) {
  const [r] = await sql<{ id: string; status: string; current_revision: number }>("select id, status, current_revision from requests where request_no = $1", [no]);
  return r;
}
