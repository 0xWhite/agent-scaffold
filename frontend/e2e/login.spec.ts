import { expect, test } from "@playwright/test";

test.describe("login before scripts load", () => {
  test.use({ javaScriptEnabled: false });

  for (const site of ["creator", "admin"] as const) {
    test(`${site} never navigates with credentials in the URL`, async ({ page, baseURL }, testInfo) => {
      const url = new URL("/", site === "admin" ? testInfo.config.metadata.adminOrigin : baseURL);
      await page.goto(url.toString());
      await page.getByLabel("邮箱").fill("test@example.test");
      await page.getByLabel("密码", { exact: true }).fill("fake-password");
      const submit = page.getByRole("button", { name: /^登\s*录$/ });
      if (await submit.isEnabled()) await submit.click();
      await expect(page).toHaveURL(url.toString(), { timeout: 2000 });
      await expect(submit).toBeDisabled();
      await expect(page.locator("form")).toHaveAttribute("method", "post");
    });
  }
});
