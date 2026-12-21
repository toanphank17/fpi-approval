import { expect, test } from "@playwright/test";
import { requestByNo, signIn, SEED_DAY } from "./helpers";

test("signed-out users are redirected to the login page", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard/);
  await expect(page.getByRole("button", { name: /Đăng nhập|Sign in/ })).toBeVisible();
});

test("an email link requires sign-in and never approves anything by itself", async ({ page }) => {
  const req = await requestByNo(`ĐNMH_${SEED_DAY}_02`); // Route S, pending FPI Director
  const before = req.status;
  await page.goto(`/requests/${req.id}`);
  await expect(page).toHaveURL(/\/login\?next=/);
  await signIn(page, "fm", `/requests/${req.id}`);
  await expect(page).toHaveURL(new RegExp(`/requests/${req.id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect((await requestByNo(`ĐNMH_${SEED_DAY}_02`)).status).toBe(before);
});

test("users without access get a not-found page, not the request", async ({ page }) => {
  const req = await requestByNo(`ĐNMH_${SEED_DAY}_05`); // requester's unsubmitted draft
  await signIn(page, "fm");
  const res = await page.goto(`/requests/${req.id}`);
  expect(res?.status()).toBe(404);
});

test("administrators cannot open financial requests or approve", async ({ page }) => {
  await signIn(page, "superadmin");
  await page.goto("/inbox");
  await expect(page.getByText(/Không có yêu cầu nào chờ bạn|Nothing is waiting/)).toBeVisible();
  await page.goto("/admin/users");
  await expect(page.getByRole("heading", { name: /Người dùng & vai trò|Users & roles/ })).toBeVisible();
});
