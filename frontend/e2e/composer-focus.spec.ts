import { expect, test } from "@playwright/test";

test("composer focus changes the existing border without adding a second ring", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("邮箱").fill("library@example.test");
  await page.getByLabel("密码", { exact: true }).fill("fixture-password");
  await page.getByRole("button", { name: /^登\s*录$/ }).click();
  const input = page.getByRole("textbox", { name: "给 Zomeli 发送消息" });
  await expect(input).toBeEditable();
  const frame = page.locator("form.composer");
  const idle = await frame.evaluate(el => ({ border: getComputedStyle(el).borderColor, shadow: getComputedStyle(el).boxShadow }));
  await input.click();
  await expect(frame).not.toHaveCSS("border-color", idle.border);
  await expect(frame).toHaveCSS("box-shadow", idle.shadow);
  await expect(frame).toHaveCSS("border-width", "1px");
  await expect(input).toHaveCSS("outline-style", "none");
  await page.emulateMedia({ forcedColors: "active" });
  await expect(frame).toHaveCSS("outline-style", "solid");
});
