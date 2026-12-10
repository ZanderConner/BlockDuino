import { expect, test, type Page } from '@playwright/test';

type Debug = { blockduino: { code: { getText(): string }; blocks: { workspace: unknown } } };

/** Collect console errors, CSP violations and requests to other origins. */
function watch(page: Page) {
  const problems: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (!['localhost', '127.0.0.1'].includes(url.hostname) && !['data:', 'blob:'].includes(url.protocol)) {
      problems.push(`third-party request: ${r.url()}`);
    }
  });
  return problems;
}

const codeText = (page: Page) => page.evaluate(() => (window as unknown as Debug).blockduino.code.getText());

test('opens with Blink in blocks and C++, with no errors or third-party requests', async ({ page }) => {
  const problems = watch(page);
  await page.goto('./');
  await expect(page.locator('.blocklySvg').first()).toBeVisible();
  await expect.poll(() => codeText(page)).toContain('digitalWrite(LED_BUILTIN, HIGH);');
  await expect(page.locator('.code .view-lines')).toContainText('pinMode(LED_BUILTIN, OUTPUT);');
  await expect(page.locator('.blocklyDraggable', { hasText: 'forever' }).first()).toBeVisible();
  expect(problems).toEqual([]);
});

test('editing a block updates the C++ at once', async ({ page }) => {
  await page.goto('./');
  await expect.poll(() => codeText(page)).toContain('delay(1000);');
  await page.evaluate(() => {
    type B = { type: string; getFieldValue(n: string): string; setFieldValue(v: string, n: string): void; getChildren(o: boolean): B[] };
    const ws = (window as unknown as Debug).blockduino.blocks.workspace as { getAllBlocks(o: boolean): B[] };
    const delay = ws.getAllBlocks(true).find((b) => b.type === 'time_delay')!;
    delay.getChildren(false)[0]!.setFieldValue('250', 'NUM');
  });
  await expect.poll(() => codeText(page)).toContain('delay(250);');
});

test('the C++ view takes typing once the C++ reader has loaded', async ({ page }) => {
  await page.goto('./');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { blockduino: { code: { editor: { getRawOptions(): { readOnly?: boolean } } } } }).blockduino.code.editor.getRawOptions().readOnly))
    .toBe(false);
  await page.locator('.code .view-lines').click();
  await page.keyboard.type('xyz');
  await expect.poll(() => page.evaluate(() => (window as unknown as { blockduino: { code: { getText(): string } } }).blockduino.code.getText())).toContain('xyz');
});

test('beginner mode by default', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.blocklyToolboxCategory', { hasText: 'Functions' })).toHaveCount(1);
  await expect(page.locator('.blocklyToolboxCategory', { hasText: 'C++' })).toHaveCount(0);
});

test('?mode=advanced unlocks more blocks', async ({ page }) => {
  await page.goto('./?mode=advanced');
  await expect(page.locator('.blocklyToolboxCategory', { hasText: 'C++' })).toHaveCount(1);
});

test('fits a 1366x768 screen with touch-sized buttons', async ({ page }) => {
  await page.goto('./');
  const size = await page.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight }));
  expect(size.w).toBeLessThanOrEqual(1366);
  expect(size.h).toBeLessThanOrEqual(768);
  for (const id of ['#btn-about', '#btn-verify', '#btn-run', '#btn-download']) {
    const box = (await page.locator(id).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }
  for (const box of await page.locator('.blocklyToolboxCategory').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) {
    expect(box).toBeGreaterThanOrEqual(44);
  }
});

test('About shows the GPL compiler notices (licence requirement)', async ({ page }) => {
  await page.goto('./');
  await page.locator('#btn-about').click();
  await expect(page.locator('#about')).toBeVisible();
  await page.locator('#about summary').click();
  await expect(page.locator('#about-notices')).toContainText('GNU GPL v3');
  await page.locator('#about button[type=submit]').click();
  await expect(page.locator('#about')).toBeHidden();
});

test('unknown paths come back to the app, keeping ?mode', async ({ page }) => {
  await page.goto('./some/deep/link?mode=advanced');
  await expect(page).toHaveURL(/^http:\/\/localhost:4173\/\?mode=advanced$/);
  await expect(page.locator('.blocklySvg').first()).toBeVisible();
});
