import { expect, test } from '@playwright/test';

test('管理员保存三类价格并发布，历史快照不随后续调价改变', async ({ page }, info) => {
  await page.goto(info.config.metadata.adminOrigin);
  await page.getByLabel('邮箱').fill('admin@example.test');
  await page.getByLabel('密码', { exact: true }).fill('fixture-password');
  await page.getByRole('button', { name: /^登\s*录$/ }).click();
  await page.getByRole('menuitem', { name: '积分定价' }).click();
  const modal = page.getByRole('dialog');
  for (const kind of ['模型 Token', '图片 SKU', '视频 Token']) {
    await page.getByRole('tab', { name: kind }).click();
    await page.getByRole('button', { name: `新增${kind}` }).click();
    await modal.getByLabel('模型 ID').fill(`fixture-${kind.split(' ')[0]}`);
    if (kind === '模型 Token') {
      await modal.getByLabel('输入成本').fill('2'); await modal.getByLabel('输出成本').fill('8');
    } else if (kind === '图片 SKU') await modal.getByLabel('单张售价').fill('20');
    else await modal.getByLabel('供应商成本').fill('1.2');
    await modal.getByRole('button', { name: '保存草稿' }).click();
    await expect(modal).toHaveCount(0);
  }
  await page.getByRole('button', { name: '发布价格' }).click();
  await modal.getByLabel('发布备注').fill('定价验收');
  await modal.getByRole('button', { name: '确认发布' }).click();
  await expect(page.getByText('已发布 v1', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '图片 SKU' }).click();
  await page.getByRole('button', { name: /^编\s*辑$/ }).click();
  await modal.getByLabel('单张售价').fill('30');
  await modal.getByRole('button', { name: '保存草稿' }).click();
  await page.getByRole('tab', { name: '发布历史' }).click();
  await page.getByRole('button', { name: '查看版本' }).click();
  await modal.getByRole('tab', { name: '图片 SKU' }).click();
  await expect(modal.getByRole('cell', { name: '20', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: '操作审计' }).click();
  await expect(page.getByRole('tabpanel', { name: '操作审计' }).getByText('admin@example.test', { exact: true })).toHaveCount(5);
});
