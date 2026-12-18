import { expect, test } from "@playwright/test";
import { requestByNo, signIn } from "./helpers";

test("mobile approver sees the summary and a sticky decision bar", async ({ page }) => {
  const req = await requestByNo("ĐNTT_26/12/18_04"); // payment Route B, pending factory manager
  await signIn(page, "fm");
  await page.goto(`/requests/${req.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const bar = page.getByTestId("decision-bar");
  await expect(bar).toBeVisible();
  await expect(bar.getByRole("button", { name: /Phê duyệt/ })).toBeVisible();
  await expect(page.getByTestId("decision-panel")).toBeVisible();
});
