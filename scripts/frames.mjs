import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const URL = process.env.APP_URL || 'http://127.0.0.1:8090/';
const OUT = path.resolve('docs/frames');
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function makePage(browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN'
  });
  const page = await context.newPage();
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  return { context, page };
}

async function capture(page, prefix, times, action) {
  const start = performance.now();
  await action();
  for (const target of times) {
    const wait = target - (performance.now() - start);
    if (wait > 0) await sleep(wait);
    await page.screenshot({ path: path.join(OUT, `${prefix}-${String(target).padStart(3, '0')}ms.png`) });
  }
}

function sheet(prefix, cols) {
  const re = new RegExp('^' + prefix + '-[0-9]+ms\\.png$');
  const files = fs.readdirSync(OUT).filter((name) => re.test(name)).sort();
  if (!files.length) return;
  const args = [
    '-label',
    '%f',
    '-tile',
    `${cols}x`,
    '-geometry',
    '250x540+8+8',
    '-background',
    '#f7fbf6',
    ...files.map((name) => path.join(OUT, name)),
    path.join(OUT, `${prefix}-sheet.png`)
  ];
  execFileSync('montage', args);
  console.log(`sheet: ${prefix}-sheet.png (${files.length} frames)`);
}

const browser = await chromium.launch({ headless: true });

// 1) 四选一入场
{
  const { context, page } = await makePage(browser);
  await capture(page, 'options', [0, 60, 120, 200, 320], async () => {
    await page.getByRole('button', { name: '认识', exact: true }).click();
  });
  await context.close();
}

// 2) 答对：彩带 + 释义
{
  const { context, page } = await makePage(browser);
  await page.getByRole('button', { name: '认识', exact: true }).click();
  await page.waitForTimeout(300);
  const correct = await page.evaluate(() => CET4.db.currentWord(CET4.db.getSession()).meaning);
  const options = await page.locator('.option').allTextContents();
  const index = options.findIndex((text) => text.includes(correct));
  await capture(page, 'correct', [0, 70, 140, 220, 340, 520, 800], async () => {
    await page.locator('.option').nth(index < 0 ? 0 : index).click();
  });
  await context.close();
}

// 3) 答错：抖动 + 正确项
{
  const { context, page } = await makePage(browser);
  await page.getByRole('button', { name: '认识', exact: true }).click();
  await page.waitForTimeout(300);
  const correct = await page.evaluate(() => CET4.db.currentWord(CET4.db.getSession()).meaning);
  const options = await page.locator('.option').allTextContents();
  let index = options.findIndex((text) => !text.includes(correct));
  if (index < 0) index = 0;
  await capture(page, 'wrong', [0, 70, 140, 220, 340], async () => {
    await page.locator('.option').nth(index).click();
  });
  await context.close();
}

// 4) 错词展开
{
  const { context, page } = await makePage(browser);
  await page.getByRole('button', { name: '不认识', exact: true }).click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /下一个|完成本轮/ }).click();
  await page.waitForTimeout(300);
  await page.locator('.navbar a[href="#/wrong"]').click();
  await page.waitForTimeout(500);
  const first = page.locator('.wrong-card').first();
  if (await first.evaluate((el) => el.classList.contains('is-open'))) {
    await first.locator('[data-action="toggle-wrong"]').click();
    await page.waitForTimeout(350);
  }
  await capture(page, 'expand', [0, 70, 140, 220, 320], async () => {
    await page.locator('.wrong-card').first().locator('[data-action="toggle-wrong"]').click();
  });
  await context.close();
}

// 5) 页面切换
{
  const { context, page } = await makePage(browser);
  await capture(page, 'tab', [0, 70, 140, 220, 320], async () => {
    await page.locator('.navbar a[href="#/settings"]').click();
  });
  await context.close();
}

sheet('options', 5);
sheet('correct', 4);
sheet('wrong', 5);
sheet('expand', 5);
sheet('tab', 5);

await browser.close();