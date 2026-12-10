import { expect, test, type Page } from '@playwright/test';

// ADR-0007: nothing is saved, so leaving after a change asks first.

type Win = { blockduino: { sync: { load(p: unknown): void }; simPanel: { canvas: { addPart(t: string): string } } } };

async function leaveAndSeeIfAsked(page: Page): Promise<boolean> {
  let asked = false;
  page.on('dialog', async (d) => {
    if (d.type() === 'beforeunload') asked = true;
    await d.accept();
  });
  // Chrome only asks after the user has interacted with the page.
  await page.locator('#tab-sim').click();
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => page.isClosed()).toBe(true);
  return asked;
}

test.describe('ephemeral IDE', () => {
  test('leaving an untouched page does not ask', async ({ page }) => {
    await page.goto('./');
    expect(await leaveAndSeeIfAsked(page)).toBe(false);
  });

  test('leaving after changing the program asks first', async ({ page }) => {
    await page.goto('./');
    await page.evaluate(() =>
      (window as unknown as Win).blockduino.sync.load({ globals: [], functions: [], setup: [], loop: [{ kind: 'raw', text: 'delay(5);' }] }),
    );
    expect(await leaveAndSeeIfAsked(page)).toBe(true);
  });

  test('leaving after adding a part asks first', async ({ page }) => {
    await page.goto('./');
    await page.evaluate(() => (window as unknown as Win).blockduino.simPanel.canvas.addPart('led'));
    expect(await leaveAndSeeIfAsked(page)).toBe(true);
  });

  test('nothing about the program is stored in the browser', async ({ page }) => {
    await page.goto('./');
    await page.evaluate(() =>
      (window as unknown as Win).blockduino.sync.load({ globals: [], functions: [], setup: [], loop: [{ kind: 'raw', text: 'delay(7);' }] }),
    );
    const stored = await page.evaluate(async () => ({
      local: localStorage.length,
      session: sessionStorage.length,
      idb: (await indexedDB.databases()).map((d) => d.name),
    }));
    expect(stored).toEqual({ local: 0, session: 0, idb: [] });
  });
});
