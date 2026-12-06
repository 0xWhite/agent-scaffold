import { expect, test } from "@playwright/test";

test.describe("login before scripts load", () => {
  test.use({ javaScriptEnabled: false });

  for (const site of ["creator", "admin"] as const) {
    test(`${site} never navigates with credentials in the URL`, async ({ page, baseURL }, testInfo) => {
      const url = new URL(site === "admin" ? "/" : "/login", site === "admin" ? testInfo.config.metadata.adminOrigin : baseURL);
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

test("landing page opens login modal, carries hero prompt into workspace, and logo returns to landing", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /从找选题、写笔记到出封面/ })).toBeVisible();

  // Preview a showcase case and close it
  await page.getByRole("button", { name: /500ml 可拆洗通勤水杯/ }).first().click();
  const previewDialog = page.getByRole("dialog");
  await expect(previewDialog.getByText("创作者提示词")).toBeVisible();
  await previewDialog.getByRole("button", { name: "继续浏览" }).click();

  // Submit a prompt in the Hero composer while logged out -> opens Login Modal with preview
  const heroInput = page.getByRole("textbox", { name: "描述你的小红书创作需求" });
  const promptText = "帮我写一篇早八通勤水杯的小红书笔记";
  await heroInput.fill(promptText);
  await page.getByRole("button", { name: "开始创作" }).click();

  const loginDialog = page.getByRole("dialog", { name: "登录创作工作台" });
  await expect(loginDialog).toBeVisible();
  await expect(loginDialog.getByText(`「${promptText}」`)).toBeVisible();
  await loginDialog.getByLabel("邮箱").fill("about@example.test");
  await loginDialog.getByLabel("密码", { exact: true }).fill("fixture-password");
  await loginDialog.getByRole("button", { name: /^登\s*录$/ }).click();

  // Prompt is carried into workspace composer
  const composer = page.getByRole("textbox", { name: "给 Zomeli 发送消息" });
  await expect(composer).toBeVisible();
  await expect(composer).toHaveValue(promptText);

  // Clicking top-left Logo returns to landing page while staying authenticated
  await page.getByRole("button", { name: "Zomeli，返回官网首页" }).click();
  await expect(page.getByRole("heading", { name: /从找选题、写笔记到出封面/ })).toBeVisible();
  await expect(page.getByRole("banner").getByRole("button", { name: "进入工作台" })).toBeVisible();

  // Returning to workspace preserves draft
  await page.getByRole("banner").getByRole("button", { name: "进入工作台" }).click();
  await expect(composer).toBeVisible();
  await expect(composer).toHaveValue(promptText);
});
