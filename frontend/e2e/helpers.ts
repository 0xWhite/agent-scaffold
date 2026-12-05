import { expect, type Page } from "@playwright/test";

export async function loginUser(page: Page, email: string, password: string, origin = "http://127.0.0.1:3310") {
  await page.goto(origin);
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码").fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page.getByRole("button", { name: "新对话" })).toBeVisible();
}

export async function loginAdmin(page: Page, email: string, password: string, origin = "http://127.0.0.1:3311") {
  await page.goto(origin);
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码").fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page.getByRole("menuitem", { name: "用户管理" })).toBeVisible();
}
