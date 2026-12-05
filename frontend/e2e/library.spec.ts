import { expect, test, type Page } from "@playwright/test";

async function login(page: Page, email: string) {
  await page.goto("/");
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码", { exact: true }).fill("fixture-password");
  await page.getByRole("button", { name: /^登\s*录$/ }).click();
  await expect(page.getByRole("textbox", { name: "给 Zomeli 发送消息" })).toBeEditable();
}

for (const kind of ["新建笔记", "从素材库选择"] as const) {
  test(`${kind}打开时不弹出关闭提示，但悬停和键盘访问仍可显示`, async ({ page }) => {
    await login(page, "library@example.test");
    if (kind === "新建笔记") {
      await page.getByRole("button", { name: "资料库", exact: true }).click();
      await page.getByRole("tab", { name: "素材库" }).click();
    }
    await page.getByRole("button", { name: kind, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: kind });
    const close = dialog.getByRole("button", { name: "关闭", exact: true });
    const tooltip = page.getByRole("tooltip").filter({ hasText: "关闭" });
    await expect(close).toBeVisible();
    await expect(tooltip).toHaveCount(0);
    const initial = kind === "新建笔记" ? dialog.getByLabel("标题", { exact: true }) : dialog.getByRole("heading", { name: kind });
    await expect(initial).toBeFocused();
    await initial.press(kind === "新建笔记" ? "Shift+Tab" : "Tab");
    await expect(close).toBeFocused();
    await expect(tooltip).toBeVisible();
    await close.press("Tab");
    await expect(tooltip).toBeHidden();
    await close.hover();
    await expect(tooltip).toBeVisible();
  });
}

test("关闭素材选择器后恢复焦点但不重新弹出素材库提示", async ({ page }) => {
  await login(page, "library@example.test");
  const opener = page.getByRole("button", { name: "从素材库选择", exact: true });
  const tip = page.getByRole("tooltip", { name: "从素材库选择", exact: true });
  const dialog = page.getByRole("dialog", { name: "从素材库选择" });
  for (const closeWith of ["button", "escape"]) {
    await opener.hover();
    await expect(tip).toBeVisible();
    await opener.click();
    await expect(dialog).toBeVisible();
    if (closeWith === "button") await dialog.getByRole("button", { name: "关闭" }).click();
    else await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
    await expect(tip).toBeHidden();
    await page.mouse.move(1, 1);
  }
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(opener).toBeFocused();
  await expect(tip).toBeVisible();
});

test("revisiting a library tab does not flash a loading panel during refresh", async ({ page }) => {
  await login(page, "library@example.test");
  await page.route("**/api/library/materials?**", route => route.fulfill({ json: { items: [], next_offset: null } }));
  let requests = 0;
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/library/history?**", async route => {
    if (++requests > 1) await hold;
    await route.fulfill({ json: { items: [], next_offset: null } });
  });
  try {
    await page.getByRole("button", { name: "资料库", exact: true }).click();
    const empty = page.getByText("暂无生成笔记", { exact: true });
    await expect(empty).toBeVisible();
    await page.getByRole("tab", { name: "素材库" }).click();
    await expect(page.getByText("暂无笔记素材", { exact: true })).toBeVisible();
    await page.getByRole("tab", { name: "资产库" }).click();
    await expect.poll(() => requests).toBe(2);
    expect(await empty.isVisible()).toBe(true);
    await expect(page.locator(".library-loading")).toHaveCount(0);
  } finally { release(); }
});

test("素材选择器切换长短列表时标签不移动", async ({ page }) => {
  await login(page, "library@example.test");
  await page.route("**/api/library/materials?**", route => route.fulfill({ json: {
    items: route.request().url().includes("kind=note") ? Array.from({ length: 18 }, (_, i) => ({
      id: String(i), name: `测试素材 ${i}`, kind: "note", created_at: "2026-11-30",
    })) : [], next_offset: null,
  } }));
  await page.getByRole("button", { name: "从素材库选择" }).click();
  const picker = page.getByRole("dialog");
  await expect(picker.getByText("测试素材 0", { exact: true })).toBeVisible();
  const types = picker.getByRole("radiogroup", { name: "素材类型" });
  const before = await types.boundingBox();
  await types.getByText("图片", { exact: true }).click();
  await expect(picker.getByText("暂无图片素材")).toBeVisible();
  expect(await types.boundingBox()).toEqual(before);
});

test("library search shows a single focus ring for mouse and keyboard", async ({ page }) => {
  await login(page, "library@example.test");
  await page.getByRole("button", { name: "资料库", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "搜索资料" });
  const field = page.locator("label.library-search").filter({ has: search });
  await field.locator("svg").click();
  for (const method of ["pointer", "keyboard"]) {
    if (method === "keyboard") {
      await search.press("Tab");
      await expect(field).toHaveCSS("outline-style", "none");
      await page.keyboard.press("Shift+Tab");
    }
    await expect(search).toBeFocused();
    await expect(field).toHaveCSS("outline-style", "solid");
    await expect(search).toHaveCSS("outline-style", "none", { timeout: 1500 });
  }
});

test("asset history can save a generated note and reuse it in another chat", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page, "library@example.test");
  const composer = page.getByRole("textbox", { name: "给 Zomeli 发送消息" });
  await composer.fill("另外写一篇，讲回家清洗。");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect(page.getByRole("button", { name: /查看稿件：回家三步/ })).toBeVisible();
  await page.getByRole("button", { name: "资料库", exact: true }).click();
  const time = page.getByRole("combobox", { name: "时间筛选" });
  await time.click();
  await expect(page.getByRole("option", { name: "全部时间" })).toHaveAttribute("aria-selected", "true");
  const filtered = page.waitForRequest(request => request.url().includes("/library/history?") && new URL(request.url()).searchParams.has("after"));
  await page.getByRole("option", { name: "最近 7 天" }).click();
  await filtered;
  await expect(time).toHaveText("最近 7 天");
  await page.getByRole("searchbox", { name: "搜索资料" }).fill("回家三步");
  const asset = page.getByRole("button", { name: "查看笔记：回家三步把杯盖洗干净" });
  await asset.click();
  const inspector = page.getByRole("complementary", { name: "资料详情" });
  const versions = inspector.getByRole("combobox", { name: "笔记版本" });
  await versions.press("Enter");
  await expect(page.getByRole("option", { name: /版本 1/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(versions).toBeFocused();
  await expect(inspector.getByRole("heading", { name: "创作要求" })).toBeVisible();
  await expect(inspector.getByRole("paragraph").filter({ hasText: "另外写一篇，讲回家清洗。" }).last()).toBeVisible();
  await page.getByRole("button", { name: "添加到素材库" }).click();
  await expect(page.getByRole("button", { name: "已在素材库" })).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath("desktop-detail.png") });
  await page.getByRole("button", { name: "返回列表" }).click();
  await expect(page.getByRole("searchbox", { name: "搜索资料" })).toHaveValue("回家三步");
  await asset.click();
  await expect(page.getByRole("button", { name: "已在素材库" })).toBeDisabled();
  await page.getByRole("button", { name: "返回原对话" }).click();
  await expect(page.getByRole("button", { name: /查看稿件：回家三步/ })).toBeVisible();
  await page.getByRole("button", { name: "新对话" }).click();
  await expect(page.getByRole("button", { name: /查看稿件：回家三步/ })).toBeHidden();
  await composer.fill("基于素材写一篇笔记");
  await page.getByRole("button", { name: "从素材库选择" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "回家三步把杯盖洗干净" }).click();
  await expect(page.getByRole("button", { name: "移除回家三步把杯盖洗干净" })).toBeVisible();
  await expect(composer).toHaveValue("基于素材写一篇笔记");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  await expect(page.getByRole("button", { name: /查看稿件：复用素材成功/ })).toBeVisible();
});

test("phone can import, preview, and remove a material", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "library-mobile@example.test");
  await page.getByRole("button", { name: "资料库", exact: true }).click();
  await page.getByRole("tab", { name: "素材库", exact: true }).click();
  await page.getByRole("combobox", { name: "时间筛选" }).click();
  await page.getByRole("option", { name: "最近 30 天" }).click();
  await expect(page.getByRole("combobox", { name: "时间筛选" })).toHaveText("最近 30 天");
  await page.getByLabel("导入笔记").setInputFiles({ name: "手机素材.md", mimeType: "text/markdown", buffer: Buffer.from("可重复使用的笔记正文") });
  await page.getByRole("button", { name: "查看笔记：手机素材" }).click();
  await expect(page.getByRole("article").getByText("可重复使用的笔记正文", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("phone-detail.png") });
  await page.getByRole("button", { name: "移除素材" }).click();
  const confirmation = page.getByRole("alertdialog", { name: "移除素材" });
  await expect(confirmation.getByRole("button", { name: "取消" })).toBeFocused();
  await confirmation.getByRole("button", { name: "确认移除" }).click();
  await expect(page.getByText("暂无笔记素材")).toBeVisible();
  await page.getByRole("button", { name: "新建笔记" }).click();
  await page.getByLabel("标题", { exact: true }).fill("手动笔记");
  await page.getByLabel("正文", { exact: true }).fill("可用作后续创作素材");
  await page.getByRole("button", { name: "保存笔记" }).click();
  await expect(page.getByRole("button", { name: "查看笔记：手动笔记" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("phone-list.png") });
});
