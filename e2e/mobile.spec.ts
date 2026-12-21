import { expect, test } from "@playwright/test";
import { requestByNo, signIn, SEED_DAY } from "./helpers";

test("mobile approver sees the summary and a sticky decision bar", async ({ page }) => {
  const req = await requestByNo(`ĐNTT_${SEED_DAY}_04`); // payment Route B, pending factory manager
  await signIn(page, "fm");
  await page.goto(`/requests/${req.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const bar = page.getByTestId("decision-bar");
  await expect(bar).toBeVisible();
  await expect(bar.getByRole("button", { name: /Phê duyệt/ })).toBeVisible();
  await expect(page.getByTestId("decision-panel")).toBeVisible();
});
