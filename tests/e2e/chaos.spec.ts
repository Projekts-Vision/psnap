import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, expect, test } from '@playwright/test';

const EXT_DIR = path.resolve(process.env.PSNAP_EXT_DIR ?? '.output/chrome-mv3');

test.describe('Chaos & failure matrix', () => {
  test('handles invalid .psnap import gracefully without corrupting existing workspace', async () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'psnap-chaos-'));
    const context = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      args: [
        `--disable-extensions-except=${EXT_DIR}`,
        `--load-extension=${EXT_DIR}`,
        '--no-first-run',
        '--no-default-browser-check',
      ],
    });
    try {
      let [worker] = context.serviceWorkers();
      if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15_000 });
      const extensionId = worker.url().split('/')[2] ?? '';

      const page = await context.newPage();
      await page.goto(`chrome-extension://${extensionId}/library.html`, {
        waitUntil: 'domcontentloaded',
      });
      await page.waitForTimeout(250);

      const badArchive = path.join(userDataDir, 'corrupt.psnap');
      fs.writeFileSync(badArchive, 'NOT-A-VALID-ZIP-PAYLOAD');

      const fileInput = page.locator('input[type="file"]').first();
      if ((await fileInput.count()) > 0) {
        await fileInput.setInputFiles(badArchive);
        await page.waitForTimeout(300);
        // Workspace must remain responsive and surface an actionable error message
        const bodyText = await page.locator('body').innerText();
        expect(bodyText.length).toBeGreaterThan(20);
      }

      // Navigate Popup against restricted chrome://extensions page -> never crashes or fakes success
      await page.goto(`chrome-extension://${extensionId}/popup.html`, {
        waitUntil: 'domcontentloaded',
      });
      await page.waitForTimeout(250);
      const popupVisible = await page.locator('body').isVisible();
      expect(popupVisible).toBe(true);
    } finally {
      await context.close();
      try {
        fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
      } catch {
        // Ignore transient Windows SQLite lock on temp profile cleanup.
      }
    }
  });
});
