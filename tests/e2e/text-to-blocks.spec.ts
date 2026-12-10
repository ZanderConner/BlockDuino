import { expect, test, type Page } from '@playwright/test';

// Build step 8 acceptance (ARCHITECTURE.md): paste a hand-written sketch into
// C++; the blocks appear, and anything unsupported shows as grey raw blocks.

type Win = {
  blockduino: {
    blocks: { workspace: { getAllBlocks(ordered: boolean): { type: string }[] } };
    sync: { program(): { loop: { kind: string }[] } };
  };
};

const cppText = (page: Page) => page.evaluate(() => (window as unknown as { blockduino: { code: { getText(): string } } }).blockduino.code.getText());

const blockTypes = (page: Page) =>
  page.evaluate(() => (window as unknown as Win).blockduino.blocks.workspace.getAllBlocks(false).map((b) => b.type));

/** Replace everything in the C++ editor with a real paste (typing would auto-indent). */
async function pasteCpp(page: Page, src: string) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  // Wait for the C++ reader to load (the editor turns editable).
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { blockduino: { code: { editor: { getRawOptions(): { readOnly?: boolean } } } } }).blockduino.code.editor.getRawOptions().readOnly))
    .toBe(false);
  await page.evaluate((text) => navigator.clipboard.writeText(text), src);
  await page.locator('.code .monaco-editor .view-lines').click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('ControlOrMeta+V');
  await expect.poll(() => page.evaluate(() => (window as unknown as { blockduino: { code: { getText(): string } } }).blockduino.code.getText())).toBe(src);
}

const SKETCH = [
  '// Fade an LED with a knob',
  'int brightness = 0;',
  '',
  'void setup() {',
  '  pinMode(9, OUTPUT);',
  '}',
  '',
  'void loop() {',
  '  brightness = analogRead(A0) / 4;',
  '  analogWrite(9, brightness);',
  '  switch (brightness) {',
  '    case 0:',
  '      break;',
  '  }',
  '  delay(10);',
  '}',
  '',
].join('\n');

test.describe('text to blocks', () => {
  test('a pasted sketch becomes blocks; what has no block becomes grey raw C++', async ({ page }) => {
    await page.goto('./');
    await pasteCpp(page, SKETCH);
    await expect.poll(() => blockTypes(page), { timeout: 5_000 }).toContain('io_analog_write');
    const types = await blockTypes(page);
    expect(types).toContain('io_pin_mode');
    expect(types).toContain('time_delay');
    expect(types.filter((t) => t === 'cpp_raw_stmt').length).toBe(2); // the comment and the switch
    // The C++ is left as typed (no reformatting while typing), and the raw parts are greyed.
    expect(await cppText(page)).toBe(SKETCH);
    await expect(page.locator('.code .cpp-raw').first()).toBeVisible();
  });

  test('a mistake in the C++ keeps the blocks and says which line', async ({ page }) => {
    await page.goto('./');
    await pasteCpp(page, 'void setup() {\n  pinMode(9, OUTPUT)\n}\n\nvoid loop() {\n}\n');
    await expect(page.locator('#banner')).toContainText('Line 2: a ";" is missing');
    // The starter's blocks are still there.
    expect(await blockTypes(page)).toContain('io_digital_write');
  });

  test('Verify compiles the C++ as typed, so error lines match the editor', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto('./');
    // Odd spacing on purpose: a re-print would move the mistake to a different line.
    await pasteCpp(page, 'void setup()\n{\n\n\n  pinMod(13, OUTPUT);\n}\nvoid loop()\n{\n}\n');
    await page.locator('#btn-verify').click();
    await expect(page.locator('#output-errors button').first()).toHaveText('Line 5', { timeout: 60_000 });
  });

  test('editing blocks after typing C++ rewrites the C++ in the standard layout', async ({ page }) => {
    await page.goto('./');
    await pasteCpp(page, 'void setup(){pinMode(9,OUTPUT);}\nvoid loop(){delay(5);}\n');
    // The starter's digitalWrite blocks are gone once the pasted C++ is in the blocks.
    await expect.poll(() => blockTypes(page)).not.toContain('io_digital_write');
    // Any blocks change (here: delete the delay block) regenerates the text.
    await page.evaluate(() => {
      const ws = (window as unknown as Win).blockduino.blocks.workspace as unknown as { getAllBlocks(o: boolean): { type: string; dispose(heal: boolean): void }[] };
      ws.getAllBlocks(false).find((b) => b.type === 'time_delay')!.dispose(true);
    });
    await expect.poll(() => cppText(page)).toBe('void setup() {\n  pinMode(9, OUTPUT);\n}\n\nvoid loop() {\n}\n');
  });
});
