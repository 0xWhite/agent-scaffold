import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

test("chat shows generated images and plays generated video from the asset library after reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("邮箱").fill("chat-media@example.test");
  await page.getByLabel("密码", { exact: true }).fill("fixture-password");
  await page.getByRole("button", { name: /^登\s*录$/ }).click();
  const composer = page.getByRole("textbox", { name: "给 Zomeli 发送消息" });
  const send = page.getByRole("button", { name: "发送", exact: true });
  await composer.fill("生成一张蓝色水杯产品图");
  await send.click();
  const image = page.getByRole("button", { name: "查看生成图片" }).getByRole("img");
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);

  await composer.fill("让上一张图动起来，镜头慢慢推近");
  await send.click();
  await expect(page.getByRole("status").filter({ hasText: "正在生成视频" })).toBeVisible();
  await page.reload();
  const video = page.locator("video[aria-label='生成视频']");
  await expect(video).toBeVisible({ timeout: 20_000 });
  expect(await video.evaluate(async (element: HTMLVideoElement) => {
    element.muted = true;
    await element.play();
    return element.duration;
  })).toBeGreaterThan(0);
  await page.getByRole("button", { name: "资料库", exact: true }).click();
  await page.getByRole("radio", { name: "视频", exact: true }).click();
  await page.getByRole("button", { name: "查看视频：生成视频.mp4" }).click();
  await expect(page.getByRole("complementary", { name: "资料详情" }).getByText("让上一张图动起来，镜头慢慢推近").last()).toBeVisible();
  await page.getByRole("button", { name: "添加到素材库" }).click();
  await expect(page.getByRole("button", { name: "已在素材库" })).toBeDisabled();
});

test("mixed chat attachments preview while uploading and survive sending and reloading", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/");
  await page.getByLabel("邮箱").fill("chat-media@example.test");
  await page.getByLabel("密码", { exact: true }).fill("fixture-password");
  await page.getByRole("button", { name: /^登\s*录$/ }).click();
  const input = page.getByLabel("添加资料");
  await expect(input).toBeEnabled();
  const png = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=red:s=64x64", "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "pipe:1"]);
  const clip = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=64x48:d=1", "-c:v", "libx264", "-movflags", "frag_keyframe+empty_moov", "-f", "mp4", "pipe:1"]);
  const files = [
    { name: "图一.png", mimeType: "image/png", buffer: png }, { name: "图二.png", mimeType: "image/png", buffer: png },
    { name: "短片.mp4", mimeType: "video/mp4", buffer: clip }, { name: "说明.txt", mimeType: "text/plain", buffer: Buffer.from("附件说明") },
  ];
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/conversations/*/attachments", async route => { await hold; await route.continue(); });
  const tray = page.getByRole("list", { name: "待发送附件" });
  try {
    await input.setInputFiles(files);
    await expect(tray.locator('img[src^="blob:"]')).toHaveCount(2);
    await expect(tray.locator('video[src^="blob:"]')).toBeVisible();
  } finally { release(); }
  await expect(tray.getByRole("button", { name: "移除说明.txt" })).toBeVisible();
  await expect(tray.getByRole("img")).toHaveCount(3);
  await page.getByRole("textbox", { name: "给 Zomeli 发送消息" }).fill("请看看附件");
  await page.getByRole("button", { name: "发送", exact: true }).click();
  const sent = page.getByRole("article").filter({ hasText: "请看看附件" }).getByRole("list", { name: "已发送附件" });
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(sent.getByRole("listitem")).toHaveCount(4);
    expect(await sent.getByRole("listitem").evaluateAll(nodes => nodes.map(node => node.getAttribute("title")))).toEqual(files.map(f => f.name));
    await expect(sent.getByText("说明.txt")).toBeVisible();
    await expect.poll(() => sent.locator("img").evaluateAll(nodes => nodes.filter(img => img.complete && img.naturalWidth > 0).length)).toBe(3);
    expect(await sent.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
});
