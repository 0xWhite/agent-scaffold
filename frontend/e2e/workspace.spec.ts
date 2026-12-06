import { expect, test, type Page } from "@playwright/test";
import { submitCreatorLoginModal } from "./helpers";

async function login(page: Page, name: string, url = "/") {
  await page.goto(url);
  if (name === "admin") {
    await page.getByLabel("邮箱").fill(`${name}@example.test`);
    await page.getByLabel("密码", { exact: true }).fill("fixture-password");
    await page.getByRole("button", { name: /^登\s*录$/ }).click();
    return;
  }
  await submitCreatorLoginModal(page, `${name}@example.test`, "fixture-password");
}

async function send(page: Page, text?: string) {
  if (text !== undefined) await page.getByRole("textbox", { name: "给 Zomeli 发送消息" }).fill(text);
  await page.getByRole("button", { name: "发送", exact: true }).click();
}

const result = (page: Page, name: string | RegExp) => page.getByRole("button", { name });

for (const { device, width, height } of [{ device: "desktop", width: 1440, height: 900 }, { device: "phone", width: 390, height: 844 }]) {
  test(`${device}: start with a prompt, find each draft, and edit only the selected title`, async ({ page }, testInfo) => {
    const phone = device === "phone";
    await page.setViewportSize({ width, height });
    await login(page, `creator-${device}`);
    const input = page.getByRole("textbox", { name: "给 Zomeli 发送消息" });
    const workspace = page.getByRole("complementary", { name: "成果工作区" });
    const close = workspace.getByRole("button", { name: phone ? "返回对话" : "收起成果" });
    const kickoff = "帮我写一篇小红书笔记。";
    const title = "通勤水杯的三个细节";
    const body = "正文保持不变。杯盖可拆卸。";
    const draftCard = result(page, `查看稿件：${title}，版本 1`);
    const screenshot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${device}-${name}.png`) });
    await expect(page.getByRole("button", { name: "写笔记", exact: true })).toBeVisible();
    await expect(input).toBeInViewport({ ratio: 1 });
    const shortcutArt = page.getByRole("region", { name: "创作快捷入口" }).locator("img");
    await expect(shortcutArt).toHaveCount(3);
    await expect.poll(() => shortcutArt.evaluateAll(images => images.every(image =>
      image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0,
    ))).toBe(true);
    await screenshot("01-start");
    const submissions: string[] = [];
    page.on("request", request => {
      if (request.method() === "POST" && request.url().endsWith("/executions")) submissions.push(request.url());
    });
    for (const label of ["找选题", "做封面", "写笔记"]) {
      await page.getByRole("button", { name: label, exact: true }).click();
      await expect(input).not.toHaveValue("");
      await expect(input).toBeFocused();
    }
    await expect(input).toHaveValue(kickoff);
    expect(submissions).toHaveLength(0);
    const points = await (await page.request.get("/api/points")).json();
    expect(points.balance).toBe(20);
    await expect(page.getByRole("article")).toHaveCount(0);
    await send(page);
    await expect(page.getByText("这次想写什么商品？可以告诉我它的特点。")).toBeVisible();
    await send(page, "是一个 500 毫升通勤水杯，杯盖可以拆下来洗。");
    await expect(draftCard).toContainText(body);
    await expect(workspace).toBeHidden();
    await expect(input).toBeVisible();
    await screenshot("02-result");
    await draftCard.click();
    await expect(workspace.getByRole("heading", { name: title })).toBeFocused();
    await expect(workspace.getByText(body)).toBeVisible();
    if (phone) await screenshot("03-read");
    await workspace.getByRole("button", { name: "改标题", exact: true }).click();
    await expect(input).toBeFocused();
    await input.fill("短一点");
    await screenshot("03-edit");
    if (phone) {
      await draftCard.click();
      await expect(workspace.getByRole("button", { name: "改标题", pressed: true })).toBeVisible();
      await close.click();
      await expect(draftCard).toBeFocused();
      await expect(input).toHaveValue("短一点");
      await expect(page.getByText(`正在修改：${title} · 标题`)).toBeVisible();
    }
    await send(page);
    const edited = result(page, "查看稿件：通勤杯，版本 2");
    await expect(edited).toContainText(body);
    if (phone) await edited.click();
    await expect(workspace.getByRole("heading", { name: "通勤杯", exact: true })).toBeVisible();
    await expect(workspace.getByText(body)).toBeVisible();
    await workspace.getByRole("button", { name: "版本历史" }).click();
    await workspace.getByRole("button", { name: "恢复", exact: true }).click();
    await expect(workspace.getByText("版本 3", { exact: true })).toBeVisible();
    await close.click();
    await send(page, "另外写一篇，讲回家清洗。");
    const second = result(page, "查看稿件：回家三步把杯盖洗干净，版本 1");
    await expect(second).toBeVisible();
    await page.reload();
    await expect(draftCard).toHaveCount(1);
    await expect(second).toHaveCount(1);
    await draftCard.click();
    await expect(workspace.getByRole("heading", { name: title })).toBeVisible();
    await expect(workspace.getByText("版本 1", { exact: true })).toBeVisible();
    await expect(workspace.getByRole("button", { name: "改标题", exact: true })).toHaveCount(0);
    await workspace.getByRole("button", { name: "查看当前版本" }).click();
    await expect(workspace.getByText("版本 3", { exact: true })).toBeVisible();
    await close.click();
    await second.click();
    await expect(workspace.getByRole("heading", { name: "回家三步把杯盖洗干净" })).toBeVisible();
    const tabBar = await workspace.getByRole("tablist").elementHandle();
    const firstTab = workspace.getByRole("tab").first();
    await firstTab.click();
    await expect(firstTab).toBeFocused();
    expect(await tabBar!.evaluate(node => node.isConnected)).toBe(true);
  });
}

test("model details are on demand and standalone product questions are free", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "about");
  const points = page.getByRole("button", { name: "0 积分", exact: true });
  await expect(points).toBeVisible();
  await expect(page.getByText("GPT-6.2 Sol", { exact: true })).toHaveCount(0);
  await points.click();
  await page.getByRole("button", { name: "关于 Zomeli" }).click();
  const about = page.getByRole("dialog", { name: "关于 Zomeli" });
  await expect(about.getByText("当前配置的文本模型")).toBeVisible();
  await expect(about.getByText("GPT-6.2 Sol", { exact: true })).toBeVisible();
  await about.getByRole("button", { name: "关闭" }).click();
  await expect(points).toBeFocused();

  await send(page, "你是什么模型？");
  await expect(page.getByRole("article").getByText(/我是 Zomeli.*当前配置的文本模型是 GPT-6.2 Sol/)).toBeVisible();
  await expect(points).toBeVisible();
  await page.reload();
  await expect(page.getByRole("article").getByText(/当前配置的文本模型是 GPT-6.2 Sol/)).toBeVisible();
  const response = await page.request.get("/api/points");
  expect(response.ok()).toBe(true);
  expect(await response.json()).toEqual({ balance: 0, price: 2, entries: [] });
});

test("refresh restores the same execution; targeted title edit preserves the draft body and history", async ({ page }) => {
  await login(page, "creator");
  const upload = page.getByLabel("添加资料");
  await expect(upload).toBeEnabled();
  await upload.setInputFiles({ name: "产品资料.txt", mimeType: "text/plain", buffer: Buffer.from("杯盖可拆卸") });
  await expect(page.getByText("产品资料.txt", { exact: true })).toBeVisible();
  const queued = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/executions"));
  const kickoff = "我下周要推新品，帮我做点小红书内容";
  await send(page, kickoff);
  expect((await queued).status()).toBe(202);
  await page.reload();
  await expect(page.getByRole("article").getByText(/2\. 通勤：从早晨出门写起/)).toBeVisible();
  await expect(page.getByRole("article").getByText(kickoff, { exact: true })).toHaveCount(1);
  await send(page, "按第二个写");
  await result(page, /查看稿件：通勤水杯的三个细节/).click();
  const workspace = page.getByRole("complementary", { name: "成果工作区" });
  await expect(workspace.getByRole("heading", { name: "通勤水杯的三个细节" })).toBeVisible();
  await workspace.getByRole("button", { name: "改标题", exact: true }).click();
  await expect(page.getByText("正在修改：通勤水杯的三个细节 · 标题")).toBeVisible();
  await send(page, "短一点");
  await expect(workspace.getByRole("heading", { name: "通勤杯", exact: true })).toBeVisible();
  await expect(workspace.getByText("正文保持不变。杯盖可拆卸。")).toBeVisible();
  await workspace.getByRole("button", { name: "版本历史" }).click();
  await workspace.getByRole("button", { name: "恢复", exact: true }).click();
  await expect(workspace.getByRole("heading", { name: "通勤水杯的三个细节" })).toBeVisible();
  await expect(workspace.getByText("版本 3", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "14 积分", exact: true }).click();
  await page.getByRole("dialog", { name: "账户与积分" }).getByRole("button", { name: "积分明细" }).click();
  await expect(page.getByRole("dialog", { name: "积分明细" }).getByRole("listitem").filter({ hasText: "Agent 执行" })).toHaveCount(3);
  expect((await page.request.get("/api/admin/ledger")).status()).toBe(401);
});

test("mobile research carries source evidence into drafting and the second cover is independently versioned", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "mobile");
  const researchRequest = "看看同类新品怎么讲，给我一个不同的切入点";
  const upload = page.getByLabel("添加资料");
  await expect(upload).toBeEnabled();
  await upload.setInputFiles({ name: "产品资料.txt", mimeType: "text/plain", buffer: Buffer.from("杯盖可拆卸") });
  await expect(page.getByText("产品资料.txt", { exact: true })).toBeVisible();
  await send(page, researchRequest);
  const workspace = page.getByRole("complementary", { name: "成果工作区" });
  const openWorkspace = result(page, /查看调研：通勤水杯/);
  if (testInfo.config.metadata.gateway) {
    await expect(page.getByRole("status")).toHaveText("正在整理参考与内容角度");
    // The gateway fixture holds this research in progress for 20 seconds.
    await expect(openWorkspace).toBeVisible({ timeout: 30_000 });
  }
  await openWorkspace.click();
  const sources = workspace.getByRole("region", { name: "参考笔记" });
  await expect(sources.getByRole("link", { name: "样本笔记" })).toHaveAttribute("href", "https://www.xiaohongshu.com/explore/0123456789abcdef01234567");
  const quotes = workspace.getByRole("region", { name: "样本原文" });
  await expect(quotes.getByText("「通勤包里随手带上」", { exact: true })).toBeVisible();
  await expect(quotes.getByRole("link", { name: "样本笔记", exact: true })).toHaveAttribute("href", "#source-x");
  await expect(quotes.getByRole("link", { name: "清洗笔记", exact: true })).toHaveCount(0);
  await expect(workspace.getByText("创作建议 · 暂无笔记依据", { exact: true })).toBeVisible();
  const angle = workspace.getByRole("region", { name: "通勤随身", exact: true });
  await expect(angle.getByText("「通勤包里随手带上」", { exact: true })).toBeHidden();
  await angle.getByText("参考来源（1）", { exact: true }).click();
  await expect(angle.getByText("「通勤包里随手带上」", { exact: true })).toBeVisible();
  await expect(angle.getByRole("link", { name: "样本笔记", exact: true })).toHaveAttribute("href", "https://www.xiaohongshu.com/explore/0123456789abcdef01234567");
  await expect(angle.getByRole("link", { name: "清洗笔记", exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("phone-research-evidence.png") });
  await angle.getByRole("button", { name: "采用角度：通勤随身", exact: true }).click();
  await expect(page.getByText("参考角度：通勤随身")).toBeVisible();
  await send(page);
  await expect(page.getByRole("textbox", { name: "给 Zomeli 发送消息" })).toHaveValue("");
  await expect(page.getByRole("status")).not.toBeVisible();
  await result(page, /查看稿件：把水杯带进通勤日常/).click();
  await expect(workspace.getByRole("heading", { name: "把水杯带进通勤日常" })).toBeVisible();
  const draftSources = workspace.getByRole("region", { name: "写稿依据" });
  await expect(draftSources.getByText("通勤随身")).toBeVisible();
  await expect(draftSources.getByText("「通勤包里随手带上」", { exact: true })).toBeVisible();
  await expect(draftSources.getByRole("link", { name: "样本笔记" })).toHaveAttribute("href", "https://www.xiaohongshu.com/explore/0123456789abcdef01234567");
  await expect(draftSources.getByRole("link", { name: "清洗笔记" })).toHaveCount(0);
  await workspace.getByRole("button", { name: "返回对话" }).click();
  await send(page, "写封面");
  await expect(page.getByRole("status")).not.toBeVisible();
  await result(page, "查看封面：封面候选，版本 1").click();
  const covers = workspace.getByRole("img", { name: /候选/ });
  await expect(covers).toHaveCount(3);
  const original = await Promise.all((await covers.all()).map(cover => cover.getAttribute("src")));
  const comparison = workspace.getByRole("region", { name: "封面候选对比" });
  await expect.poll(() => comparison.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  const desktopBounds = await covers.evaluateAll(images => images.map(image => ({ x: image.getBoundingClientRect().x, y: image.getBoundingClientRect().y })));
  expect(new Set(desktopBounds.map(box => box.y)).size).toBe(1);
  expect(desktopBounds[0].x).toBeLessThan(desktopBounds[1].x);
  expect(desktopBounds[1].x).toBeLessThan(desktopBounds[2].x);
  await page.setViewportSize({ width: 390, height: 844 });
  const selectSecond = workspace.getByRole("button", { name: "选中候选 2" });
  await selectSecond.click();
  await expect(selectSecond).toHaveAttribute("aria-pressed", "true");
  await expect(selectSecond).toContainText("已选中");
  await expect.poll(() => comparison.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  await page.screenshot({ path: testInfo.outputPath("phone-cover-comparison.png") });
  await workspace.getByRole("button", { name: "修改候选 2" }).click();
  await expect(page.getByText("正在修改：封面组 1 · 候选 2", { exact: true })).toBeVisible();
  await send(page, "只换背景");
  await expect(page.getByRole("status")).not.toBeVisible();
  await result(page, "查看封面：封面候选，版本 2").click();
  await expect(workspace.getByText("版本 2", { exact: true })).toBeVisible();
  const updated = await Promise.all((await covers.all()).map(cover => cover.getAttribute("src")));
  expect(updated[0]).toBe(original[0]);
  expect(updated[1]).not.toBe(original[1]);
  expect(updated[2]).toBe(original[2]);
  const downloaded = page.waitForEvent("download");
  await workspace.getByRole("link", { name: "下载", exact: true }).nth(1).click();
  expect(await (await downloaded).failure()).toBeNull();
  await workspace.getByRole("button", { name: "版本历史" }).click();
  await workspace.getByRole("button", { name: "恢复", exact: true }).click();
  await expect(covers.nth(1)).toHaveAttribute("src", original[1]!);
  await workspace.getByRole("button", { name: "返回对话" }).click();
  await send(page, "写封面");
  await expect(page.getByRole("status")).not.toBeVisible();
  await send(page, "用第二张封面，只换背景");
  await expect(page.getByText(/有多组封面/)).toBeVisible();
  await page.getByRole("button", { name: "成果", exact: true }).click();
  const tabs = workspace.getByRole("tablist", { name: "选择成果" });
  await expect(tabs.getByRole("tab", { name: "封面组 2", exact: true })).toBeVisible();
  const activeTab = tabs.getByRole("tab", { name: "封面组 2", exact: true });
  await activeTab.focus();
  await activeTab.press("ArrowLeft");
  await expect(tabs.getByRole("tab", { name: "封面组 1", exact: true })).toBeFocused();
  await expect(workspace.getByRole("heading", { name: "封面候选", exact: true })).toBeVisible();
  await workspace.getByRole("button", { name: "选中候选 2" }).click();
  await workspace.getByRole("button", { name: "修改候选 2" }).click();
  await expect(page.getByText("正在修改：封面组 1 · 候选 2", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "最近对话", exact: true }).click();
  const history = page.getByRole("dialog", { name: "最近对话" });
  await expect(history.getByRole("button", { name: researchRequest, exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(history).toBeHidden();
  await expect(page.getByRole("button", { name: "最近对话", exact: true })).toBeFocused();
});

test("mobile research with no samples clearly labels angles and still drafts from the original brief", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "fallback");
  await page.getByLabel("添加资料").setInputFiles({ name: "产品资料.txt", mimeType: "text/plain", buffer: Buffer.from("杯盖可拆卸") });
  await expect(page.getByText("产品资料.txt", { exact: true })).toBeVisible();
  await send(page, "查一个没有样本的水杯关键词");
  await expect(page.getByText(/没有取得可核对的小红书样本/)).toBeVisible();
  const suggestion = result(page, /查看调研：无样本验收/);
  await expect(suggestion).toContainText("创作建议 · 0 条参考笔记");
  await suggestion.click();
  const workspace = page.getByRole("complementary", { name: "成果工作区" });
  await expect(workspace.getByText("本次检索未返回可核对的笔记", { exact: true })).toBeVisible();
  await expect(workspace.getByText("暂无可核对的摘录。", { exact: true })).toBeVisible();
  await expect(workspace.getByText("创作建议 · 暂无笔记依据", { exact: true })).toHaveCount(3);
  await workspace.getByRole("button", { name: "采用角度：拆洗演示", exact: true }).click();
  await expect(page.getByText("参考角度：拆洗演示")).toBeVisible();
  await send(page);
  await expect(page.getByRole("status")).not.toBeVisible();
  await result(page, /查看稿件：介绍可拆卸杯盖/).click();
  await expect(workspace.getByRole("heading", { name: "介绍可拆卸杯盖", exact: true })).toBeVisible();
  const basis = workspace.getByRole("region", { name: "写稿依据" });
  await expect(basis.getByText("此角度暂无可核对的笔记来源。", { exact: true })).toBeVisible();
  await expect(basis.getByRole("link")).toHaveCount(0);
});

test("admins can find users and view execution and ledger tables with a separate session", async ({ page, request, baseURL, context }, testInfo) => {
  const email = "creator@example.test";
  await expect(await request.post("/api/auth/user/login", {
    data: { email, password: "fixture-password" },
  })).toBeOK();
  const conversation = await request.post("/api/conversations");
  await expect(conversation).toBeOK();
  const { id } = await conversation.json();
  const text = "帮我写一篇小红书笔记。";
  const execution = await request.post(`/api/conversations/${id}/executions`, {
    data: { text, request_id: "admin-records-e2e" },
  });
  await expect(execution).toBeOK();
  const runId = (await execution.json()).id;
  const events = await request.get(`/api/executions/${runId}/events`);
  expect(await events.text()).toContain('"status": "succeeded"');

  await login(page, "admin", testInfo.config.metadata.adminOrigin);
  const accountCell = page.getByRole("cell", { name: email, exact: true });
  await expect(accountCell).toBeVisible();
  await page.getByText("执行记录", { exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "用户账号" })).toBeVisible();
  await expect(accountCell.first()).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "错误信息" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "预计扣费" })).toBeVisible();
  const search = page.getByRole("searchbox", { name: "搜索" });
  await search.fill(runId);
  await search.press("Enter");
  const runRow = page.getByRole("row").filter({ hasText: text });
  await expect(runRow).toHaveCount(1);
  await runRow.getByRole("button", { name: "查看详情" }).click();
  const detail = page.getByRole("dialog", { name: "执行详情" });
  await expect(detail.getByRole("region", { name: "用户输入" })).toContainText(text);
  await expect(detail.getByRole("region", { name: "Agent 回复" })).toContainText("这次想写什么商品？");
  await detail.getByRole("button", { name: "查看扣费流水" }).click();
  await expect(page.getByRole("columnheader", { name: "用户账号" })).toBeVisible();
  await expect(accountCell.first()).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "变动" })).toBeVisible();
  await expect(search).toHaveValue(runId);
  const ledgerRow = page.getByRole("row").filter({ has: accountCell });
  await expect(ledgerRow).toHaveCount(1);
  await expect(ledgerRow.getByRole("cell", { name: "-2", exact: true })).toBeVisible();
  await ledgerRow.getByRole("button", { name: "查看任务" }).click();
  await expect(detail.getByRole("region", { name: "用户输入" })).toContainText(text);
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await page.getByText("管理员账号", { exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "邮箱" })).toBeVisible();
  await expect(page.getByRole("row", { name: /admin@example\.test/ })).toBeVisible();
  await page.getByRole("button", { name: "添加管理员" }).click();
  const createAdmin = page.getByRole("dialog", { name: "添加管理员账号" });
  await createAdmin.getByLabel("邮箱").fill("new-admin@example.test");
  await createAdmin.getByLabel("初始密码").fill("another-secure-password");
  await createAdmin.getByRole("button", { name: "创建账号" }).click();
  const adminRow = page.getByRole("row", { name: /new-admin@example\.test/ });
  await expect(adminRow).toBeVisible();
  await adminRow.getByRole("switch", { name: "停用new-admin@example.test" }).click();
  await page.getByRole("button", { name: "OK" }).click();
  await expect(adminRow.getByText("已停用")).toBeVisible();
  expect((await page.request.get(`${baseURL}/api/conversations`)).status()).toBe(401);
  if (testInfo.config.metadata.gateway) {
    expect(await context.cookies()).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "zomeli_admin", secure: true, httpOnly: true, sameSite: "Strict" }),
    ]));
    const crossOriginLogin = await page.request.post(new URL("/api/auth/user/login", baseURL).toString(), {
      headers: { Origin: "https://untrusted.example.test" },
      data: { email: "creator@example.test", password: "fixture-password" },
    });
    expect(crossOriginLogin.status()).toBe(403);
  }
});

test("research steps survive a dropped stream and refresh without submitting or billing twice", async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    let firstStream = true;
    window.fetch = (input, init) => {
      if (firstStream && typeof input === "string" && input.endsWith("/events")) {
        firstStream = false;
        const interrupt = new AbortController();
        window.addEventListener("drop-test-stream", () => interrupt.abort(), { once: true });
        return fetch(input, { ...init, signal: AbortSignal.any([interrupt.signal, ...(init?.signal ? [init.signal] : [])]) });
      }
      return fetch(input, init);
    };
  });
  await login(page, "reconnect");
  const submissions: string[] = [];
  const subscriptions: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/executions")) submissions.push(request.url());
    if (request.method() === "GET" && request.url().endsWith("/events")) subscriptions.push(request.url());
  });
  const queued = page.waitForResponse(response => response.request().method() === "POST" && response.url().endsWith("/executions"));
  await send(page, "慢速调研用于断线验收");
  const { id, conversation_id } = await (await queued).json();
  await expect(page.getByRole("status")).toHaveText("正在整理参考与内容角度");
  const progress = page.locator(".run-progress");
  const steps = page.getByRole("list", { name: "任务步骤" });
  const realSteps = ["已收到请求", "正在理解你的需求", "正在查找参考笔记", "正在整理参考与内容角度"];
  await expect(steps).toBeHidden();
  await progress.getByRole("button").click();
  await expect(steps.getByRole("listitem")).toHaveText(realSteps);
  const snapshot = await (await page.request.get(`/api/conversations/${conversation_id}`)).json();
  expect(snapshot.execution.status).toBe("running");
  const resubscribed = page.waitForRequest(request =>
    request.url().endsWith(`/executions/${id}/events`) && Number(request.headers()["last-event-id"]) > 0,
  );
  await page.evaluate(() => window.dispatchEvent(new Event("drop-test-stream")));
  await expect(page.getByRole("status")).toHaveText("正在重新连接");
  await resubscribed;
  await expect(page.getByRole("status")).toHaveText("正在整理参考与内容角度");
  await expect(steps.getByRole("listitem")).toHaveText(realSteps);
  const replay = page.waitForRequest(request => request.url().endsWith(`/executions/${id}/events`) && request.headers()["last-event-id"] === "0");
  await page.reload();
  await replay;
  await expect(page.getByRole("status")).toHaveText("正在整理参考与内容角度");
  await progress.getByRole("button").click();
  await expect(steps.getByRole("listitem")).toHaveText(realSteps);
  const research = result(page, /查看调研：断线验收/);
  await expect(research).toBeVisible({ timeout: testInfo.config.metadata.gateway ? 30_000 : 12_000 });
  await research.click();
  const workspace = page.getByRole("complementary", { name: "成果工作区" });
  await expect(workspace.getByRole("heading", { name: "断线验收 · 研究" })).toBeVisible({ timeout: testInfo.config.metadata.gateway ? 30_000 : 5_000 });
  await expect(research).toHaveCount(1);
  await expect(page.getByRole("article").getByText("慢速调研用于断线验收", { exact: true })).toHaveCount(1);
  expect(submissions).toHaveLength(1);
  expect(subscriptions).toHaveLength(3);
  const points = await (await page.request.get("/api/points")).json();
  expect(points.balance).toBe(18);
  expect(points.entries.filter((entry: { amount: number }) => entry.amount < 0)).toEqual([
    expect.objectContaining({ amount: -2, execution_id: id }),
  ]);
});

test("a simple task shows one status and can be retried after a displayed failure", async ({ page }) => {
  await login(page, "retry");
  await send(page, "测试失败后重试写稿");
  await expect(page.getByRole("status")).toBeVisible();
  await expect(page.getByRole("list", { name: "任务步骤" })).toHaveCount(0);
  const alert = page.getByRole("alert").filter({ hasText: "写稿服务暂时不可用" });
  await expect(alert).toBeVisible();
  const before = await (await page.request.get("/api/points")).json();
  expect(before.balance).toBe(20);
  await alert.getByRole("button", { name: "重试" }).click();
  await expect(result(page, "查看稿件：重试后的稿件，版本 1")).toBeVisible();
  await expect(alert).toBeHidden();
  await expect(page.getByRole("article").getByText("测试失败后重试写稿", { exact: true })).toHaveCount(1);
  const after = await (await page.request.get("/api/points")).json();
  expect(after.entries.filter((entry: { amount: number }) => entry.amount < 0)).toHaveLength(1);
  expect(after.balance).toBe(18);
});

test("admin activates a package and adjusts permanent points; creator sees both balances", async ({ page, context, baseURL }, testInfo) => {
  await login(page, "admin", testInfo.config.metadata.adminOrigin);
  await page.getByRole("menuitem", { name: "套餐管理" }).click();
  await page.getByRole("button", { name: "新建套餐" }).click();
  const catalog = page.getByRole("dialog", { name: "新建套餐" });
  await catalog.getByLabel("套餐名称").fill("创作月包");
  await catalog.getByLabel("套餐积分").fill("30");
  await catalog.getByRole("button", { name: "保存套餐" }).click();
  await expect(page.getByRole("cell", { name: "创作月包" })).toBeVisible();

  await page.getByRole("menuitem", { name: "用户管理" }).click();
  const userRow = page.getByRole("row", { name: /package@example\.test/ });
  await userRow.getByRole("button", { name: "套餐与额度" }).click();
  const quota = page.getByRole("dialog", { name: "套餐与额度" });
  await quota.getByRole("button", { name: "开通套餐" }).click();
  await quota.getByLabel("选择套餐").click();
  await page.getByText("创作月包 · 30 积分 / 30 天", { exact: true }).click();
  await quota.getByLabel("操作原因").fill("本月试用");
  await quota.getByRole("button", { name: "确认开通" }).click();
  await expect(quota.getByText("套餐已开通")).toBeVisible();
  await quota.getByRole("button", { name: "增减长期积分" }).click();
  await quota.getByLabel("积分变动").fill("-3");
  await quota.getByLabel("操作原因").fill("修正赠送金额");
  await quota.getByRole("button", { name: "确认调整" }).click();
  await expect(quota.getByText("长期可用 7 积分", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("admin-quota.png") });
  await page.keyboard.press("Escape");
  await expect(userRow.getByRole("cell", { name: "37", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "积分流水" }).click();
  const adjustment = page.getByRole("row", { name: /修正赠送金额/ });
  await expect(adjustment.getByRole("cell", { name: "admin@example.test", exact: true })).toBeVisible();
  await expect(adjustment.getByRole("cell", { name: "-3", exact: true })).toBeVisible();

  const creator = await context.newPage();
  await creator.setViewportSize({ width: 390, height: 844 });
  await login(creator, "package", baseURL);
  await creator.getByRole("button", { name: "37 积分" }).click();
  const account = creator.getByRole("dialog", { name: "账户与积分" });
  await expect(account.getByText("套餐可用 30 / 30 积分")).toBeVisible();
  await expect(account.getByText(/长期可用 7 积分/)).toBeVisible();
  await expect(account.getByText("修正赠送金额")).toHaveCount(0);
  await account.getByText("查看可开通的套餐").click();
  await expect(account.getByText("30 积分 · 有效期 30 天")).toBeVisible();
  await creator.screenshot({ path: testInfo.outputPath("creator-package.png") });
  await account.getByRole("button", { name: "积分明细" }).click();
  const ledger = creator.getByRole("dialog", { name: "积分明细" });
  await expect(ledger.getByText("修正赠送金额")).toBeVisible();
  await expect(ledger.getByText("-3", { exact: true })).toBeVisible();
});

test("points ledger scrolls independently and returns to the account overview", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.route("**/api/points", async route => {
    await route.fulfill({ json: {
      balance: 0,
      price: 2,
      entries: Array.from({ length: 24 }, (_, index) => ({
        amount: -2, reason: "agent_execution", created_at: "2026-11-29T09:00:00Z", note: `验收记录 ${index + 1}`,
      })),
    } });
  });
  await login(page, "about");
  const points = page.getByRole("button", { name: "0 积分", exact: true });
  await points.click();
  const account = page.getByRole("dialog", { name: "账户与积分" });
  const opener = account.getByRole("button", { name: "积分明细" });
  await expect(account.getByRole("list", { name: "积分变动记录" })).toHaveCount(0);
  await opener.click();

  const ledger = page.getByRole("dialog", { name: "积分明细" });
  const heading = ledger.getByRole("heading", { name: "积分明细" });
  const list = ledger.getByRole("list", { name: "积分变动记录" });
  const last = list.getByText("验收记录 24", { exact: true });
  await expect(heading).toBeFocused();
  await expect(list.getByRole("listitem")).toHaveCount(24);
  const scroll = ledger.getByRole("region", { name: "积分明细滚动区" });
  expect(await scroll.evaluate(element => element.clientHeight)).toBeLessThanOrEqual(330);
  await expect(last).not.toBeInViewport();
  const before = await heading.boundingBox();
  await scroll.focus();
  await scroll.press("End");
  await expect(last).toBeInViewport();
  expect(await heading.boundingBox()).toEqual(before);
  await page.screenshot({ path: testInfo.outputPath("points-ledger.png") });

  await ledger.getByRole("button", { name: "返回账户与积分" }).click();
  await expect(opener).toBeFocused();
  await opener.click();
  await ledger.getByRole("button", { name: "关闭" }).click();
  await expect(points).toBeFocused();
});
