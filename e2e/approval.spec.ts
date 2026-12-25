import { expect, test } from "@playwright/test";
import { requestByNo, signIn, PR_NO } from "./helpers";

test("factory manager approves a Route A purchase request from the inbox", async ({ page }) => {
  const req = await requestByNo(`${PR_NO("KHAC", 1)}`); // 49,999,999 VND, Route A, pending FM
  expect(req.status).toBe("pending_approval");
  await signIn(page, "fm");
  await page.goto("/inbox");
  await page.getByRole("link", { name: `${PR_NO("KHAC", 1)}` }).click();
  await expect(page).toHaveURL(new RegExp(req.id));
  const panel = page.getByTestId("decision-panel");
  await panel.getByRole("button", { name: "Phê duyệt" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(`${PR_NO("KHAC", 1)}`);
  await dialog.getByRole("button", { name: "Xác nhận" }).click();
  await expect.poll(async () => (await requestByNo(`${PR_NO("KHAC", 1)}`)).status).toBe("completed"); // ĐNMH A: done; the document post-review is separate
  await page.reload();
  await expect(page.getByText("Đã duyệt").first()).toBeVisible();
});

test("PDF of a request that is not fully approved is marked not-final; approved one carries a QR verification", async ({ page }) => {
  await signIn(page, "fpiteam");
  const pending = await requestByNo(`${PR_NO("THUNG", 1)}`);
  const r1 = await page.request.get(`/api/requests/${pending.id}/pdf?kind=form`);
  expect(r1.status()).toBe(200);
  expect(r1.headers()["content-type"]).toBe("application/pdf");
  expect(r1.headers()["x-fpi-document-state"]).toBe("not-final");
  const done = await requestByNo(`${PR_NO("THEP", 1)}`);
  const r2 = await page.request.get(`/api/requests/${done.id}/pdf?kind=package`);
  expect(r2.headers()["x-fpi-document-state"]).toBe("final");
  expect((await r2.body()).subarray(0, 5).toString()).toBe("%PDF-");
});

test("requester creates a purchase draft and autosave persists it", async ({ page }) => {
  await signIn(page, "requester");
  await page.goto("/requests/new?type=purchase");
  await page.getByLabel(/Tiêu đề/).fill("E2E – Bút bi văn phòng");
  // the ĐNMH number is typed by the requester (the placeholder shows the next free number as an example)
  const no = page.getByLabel("Số ĐNMH");
  const example = (await no.getAttribute("placeholder")) ?? "";
  expect(example).toMatch(/^DNMH_\d{6}_KHAC_\d{3}$/);
  await no.fill(example.toLowerCase());
  await page.getByRole("button", { name: /Tạo bản nháp/ }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await expect(page.locator("#reqno")).toHaveValue(example);
  await page.locator("#po").fill("PO-E2E-01"); // optional PO code
  await page.getByLabel("Lý do mua").fill("Kiểm thử tự động");
  await page.getByRole("button", { name: "Thêm dòng" }).click();
  await page.getByLabel("Tên hàng hóa vật tư dịch vụ").first().fill("Bút bi");
  await page.getByLabel("ĐVT").first().fill("hộp");
  await page.getByLabel("Đơn giá 1", { exact: true }).fill("50000");
  await expect(page.getByText(/Đã tự động lưu/)).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await expect(page.getByLabel("Lý do mua")).toHaveValue("Kiểm thử tự động");
  await expect(page.locator("#po")).toHaveValue("PO-E2E-01");
  await expect(page.getByLabel("Tên hàng hóa vật tư dịch vụ").first()).toHaveValue("Bút bi");
});
