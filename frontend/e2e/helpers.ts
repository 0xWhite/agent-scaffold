import { expect, type Page } from "@playwright/test";

export async function submitCreatorLoginModal(page: Page, email: string, password: string) {
  await page.getByRole("banner").getByRole("button", { name: "登录", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "登录创作工作台" });
  await dialog.getByLabel("邮箱").fill(email);
  await dialog.getByLabel("密码", { exact: true }).fill(password);
  await dialog.getByRole("button", { name: /^登\s*录$/ }).click();
}

export async function loginUser(page: Page, email: string, password: string, origin = "http://127.0.0.1:3310") {
  await page.goto(origin);
  await submitCreatorLoginModal(page, email, password);
  await expect(page.getByRole("button", { name: "新对话" })).toBeVisible();
}

export async function loginAdmin(page: Page, email: string, password: string, origin = "http://127.0.0.1:3311") {
  await page.goto(origin);
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码").fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page.getByRole("menuitem", { name: "用户管理" })).toBeVisible();
}
