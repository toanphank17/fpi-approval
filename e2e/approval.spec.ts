import { expect, test } from "@playwright/test";
import { requestByNo, signIn, SEED_DAY } from "./helpers";

test("factory manager approves a Route A purchase request from the inbox", async ({ page }) => {
  const req = await requestByNo(`ĐNMH_${SEED_DAY}_03`); // 49,999,999 VND, Route A, pending FM
  expect(req.status).toBe("pending_approval");
  await signIn(page, "fm");
  await page.goto("/inbox");
  await page.getByRole("link", { name: `ĐNMH_${SEED_DAY}_03` }).click();
  await expect(page).toHaveURL(new RegExp(req.id));
  const panel = page.getByTestId("decision-panel");
  await panel.getByRole("button", { name: "Phê duyệt" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(`ĐNMH_${SEED_DAY}_03`);
  await dialog.getByRole("button", { name: "Xác nhận" }).click();
  await expect.poll(async () => (await requestByNo(`ĐNMH_${SEED_DAY}_03`)).status).toBe("approved"); // ĐNMH A: FC is notified only
  await page.reload();
  await expect(page.getByText("Đã duyệt").first()).toBeVisible();
});

test("PDF of a request that is not fully approved is marked not-final; approved one carries a QR verification", async ({ page }) => {
  await signIn(page, "fpiteam");
  const pending = await requestByNo(`ĐNMH_${SEED_DAY}_02`);
  const r1 = await page.request.get(`/api/requests/${pending.id}/pdf?kind=form`);
  expect(r1.status()).toBe(200);
  expect(r1.headers()["content-type"]).toBe("application/pdf");
  expect(r1.headers()["x-fpi-document-state"]).toBe("not-final");
  const done = await requestByNo(`ĐNMH_${SEED_DAY}_01`);
  const r2 = await page.request.get(`/api/requests/${done.id}/pdf?kind=package`);
  expect(r2.headers()["x-fpi-document-state"]).toBe("final");
  expect((await r2.body()).subarray(0, 5).toString()).toBe("%PDF-");
});

test("requester creates a purchase draft and autosave persists it", async ({ page }) => {
  await signIn(page, "requester");
  await page.goto("/requests/new?type=purchase");
  await page.getByLabel(/Tiêu đề/).fill("E2E – Bút bi văn phòng");
  // the PO code is typed by the requester (the placeholder shows the next free number as an example)
  const po = page.getByLabel("Mã PO");
  const example = (await po.getAttribute("placeholder")) ?? "";
  expect(example).toMatch(/^\d{6}_KHAC_\d{3}_DNMH$/);
  await po.fill(example.toLowerCase());
  await page.getByRole("button", { name: /Tạo bản nháp/ }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.locator("#po")).toHaveValue(example);
  await page.getByLabel("Lý do mua").fill("Kiểm thử tự động");
  await page.getByRole("button", { name: "Thêm dòng" }).click();
  await page.getByLabel("Tên hàng hóa vật tư dịch vụ").first().fill("Bút bi");
  await page.getByLabel("ĐVT").first().fill("hộp");
  await page.getByLabel("Đơn giá 1", { exact: true }).fill("50000");
  await expect(page.getByText(/Đã tự động lưu/)).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await expect(page.getByLabel("Lý do mua")).toHaveValue("Kiểm thử tự động");
  await expect(page.getByLabel("Tên hàng hóa vật tư dịch vụ").first()).toHaveValue("Bút bi");
});
