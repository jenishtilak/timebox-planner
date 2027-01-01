// Usage: node scripts/existing-timebox-regression.mjs [base URL]
// Set PLAYWRIGHT_MODULE and CHROME_PATH if Playwright or Chrome are not installed locally.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const moduleName = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(moduleName ? (moduleName.startsWith('/') ? pathToFileURL(moduleName).href : moduleName) : 'playwright-core');
const base = process.argv[2] || 'http://localhost:4173/timebox-planner/';
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
const now = new Date();
const pad = n => String(n).padStart(2, '0');
const today = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());

try {
  for (const mobile of [true, false]) for (const theme of ['light', 'dark']) for (const legacy of [true, false]) {
    const name = (mobile ? 'mobile' : 'desktop') + '-' + theme + '-' + (legacy ? 'legacy' : 'new');
    const context = await browser.newContext({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      colorScheme: theme, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

    const fixture = {
      version: 1,
      settings: { theme, dayStartMinutes: legacy ? 540 : 300, dayEndMinutes: legacy ? 1020 : 1380 },
      days: {
        [today]: {
          date: today,
          blocks: legacy ? [
            { id: 'legacy', title: 'Regression box', startMinutes: 600, durationMinutes: 60 },
            { id: 'outside', title: 'Outside hours', startMinutes: 1080, durationMinutes: 60, color: 'sage' },
          ] : [],
        },
      },
    };
    await page.addInitScript(data => {
      if (!sessionStorage.getItem('regression-seeded')) {
        localStorage.setItem('timebox-planner-data', JSON.stringify(data));
        localStorage.setItem('timebox-planner-nvidia-key', 'mock');
        sessionStorage.setItem('regression-seeded', '1');
      }
    }, fixture);
    await page.goto(base, { waitUntil: 'networkidle' });
    const skip = page.getByRole('button', { name: 'Skip', exact: true });
    if (await skip.count()) await skip.first().click();

    const center = async locator => {
      await locator.evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await page.waitForTimeout(80);
    };
    const tap = async locator => {
      await center(locator);
      if (mobile) await locator.tap(); else await locator.click();
    };
    const saved = async () => {
      await page.waitForTimeout(300);
      return page.evaluate(date => JSON.parse(localStorage.getItem('timebox-planner-data')).days[date].blocks, today);
    };

    if (!legacy) {
      const slot = page.locator('.slot[data-minutes="600"] .slot-track');
      await tap(slot);
      const dialog = page.getByRole('dialog', { name: 'Time box' });
      await dialog.getByLabel('Title').fill('Regression box');
      await dialog.getByLabel('Length').selectOption('60');
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      await saved();
    }

    await page.waitForTimeout(300);
    await page.reload({ waitUntil: 'networkidle' });
    const block = page.locator('.time-block').filter({ hasText: 'Regression box' });
    await block.waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
    await center(block);
    assert.equal(await block.evaluate(e => {
      const r = e.getBoundingClientRect();
      return e.contains(document.elementFromPoint(r.left + 30, r.top + r.height / 2));
    }), true, name + ': timeline block is covered');

    const r = await block.boundingBox();
    if (mobile) await page.touchscreen.tap(r.x + 30, r.y + r.height / 2);
    else await page.mouse.click(r.x + 30, r.y + r.height / 2);
    let dialog = page.getByRole('dialog', { name: 'Time box' });
    await dialog.getByLabel('Title').fill('Regression box edited');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });

    await center(block);
    const drag = await block.boundingBox();
    await page.mouse.move(drag.x + 30, drag.y + drag.height / 2);
    await page.mouse.down();
    await page.mouse.move(drag.x + 30, drag.y + drag.height / 2 + 15, { steps: 3 });
    await page.mouse.move(drag.x + 30, drag.y + drag.height / 2 + 62, { steps: 5 });
    await page.mouse.up();
    let blocks = await saved();
    assert.equal(blocks.find(b => b.title === 'Regression box edited')?.startMinutes, 630, name + ': drag');

    await center(block);
    const handle = await block.locator('.resize-handle.bottom').boundingBox();
    const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 15, { steps: 3 });
    await page.mouse.move(x, y + 62, { steps: 5 });
    await page.mouse.up();
    blocks = await saved();
    assert.equal(blocks.find(b => b.title === 'Regression box edited')?.durationMinutes, 90, name + ': resize');

    if (legacy) {
      await tap(page.locator('.day-box-list').getByRole('button', { name: /Edit Outside hours/ }));
      dialog = page.getByRole('dialog', { name: 'Time box' });
      assert.equal(await dialog.getByLabel('Starts').inputValue(), '1080');
      await dialog.getByLabel('Title').fill('Outside hours renamed');
      await dialog.getByRole('button', { name: 'Save', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      blocks = await saved();
      assert.equal(blocks.find(b => b.id === 'outside')?.title, 'Outside hours renamed');
      assert.equal(blocks.find(b => b.id === 'outside')?.startMinutes, 1080);
    }

    await page.locator('button:visible').filter({ hasText: /^Week$/ }).first().click();
    const weekBox = page.locator('.week-box-list').getByRole('button', { name: /Edit Regression box edited/ });
    await tap(weekBox);
    dialog = page.getByRole('dialog', { name: 'Time box' });
    await dialog.getByLabel('Title').fill('Edited from week');
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    blocks = await saved();
    assert.ok(blocks.some(b => b.title === 'Edited from week'));
    assert.deepEqual(errors, [], name + ': browser errors');
    console.log('PASS ' + name);
    await context.close();
  }
} finally {
  await browser.close();
}
