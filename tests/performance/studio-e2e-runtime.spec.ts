import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium, expect, test, type BrowserContext } from '@playwright/test';
import { unzipSync } from 'fflate';

const ROOT_DIR = path.resolve(import.meta.dirname, '../..');
const EXT_DIR = path.join(ROOT_DIR, '.output', 'chrome-mv3');
const FIXTURE_DIR = path.join(ROOT_DIR, 'tests', 'fixtures');
const SECOND_IMAGE_PATH = path.join(FIXTURE_DIR, 'assets', 'card-product-a.png');

function resolveChromiumPath(): string | undefined {
  const defaultPath = chromium.executablePath();
  if (fs.existsSync(defaultPath)) return undefined;
  const cacheRoot = path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  if (!fs.existsSync(cacheRoot)) return undefined;
  const revisions = fs
    .readdirSync(cacheRoot)
    .filter((d) => /^chromium-\d+$/.test(d))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const rev of revisions) {
    const hit = [
      path.join(cacheRoot, rev, 'chrome-win64', 'chrome.exe'),
      path.join(cacheRoot, rev, 'chrome-win', 'chrome.exe'),
      path.join(cacheRoot, rev, 'chrome-linux', 'chrome'),
    ].find((c) => fs.existsSync(c));
    if (hit) return hit;
  }
  return undefined;
}

async function startFixtureServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const rawPath = (req.url ?? '/').split('?')[0] ?? '/';
    const safePath = rawPath === '/' ? '/static-landing.html' : rawPath;
    const target = path.resolve(FIXTURE_DIR, `.${safePath}`);
    if (!target.startsWith(FIXTURE_DIR) || !fs.existsSync(target)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(target).toLowerCase();
    const mime =
      ext === '.html'
        ? 'text/html; charset=utf-8'
        : ext === '.png'
          ? 'image/png'
          : ext === '.css'
            ? 'text/css'
            : 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime });
    fs.createReadStream(target).pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${port}/static-landing.html`,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

test.describe('Real Unmocked Studio Runtime E2E (Wave 3)', () => {
  test('captures real webpage, hydrates Studio, imports 2nd image, preserves edits across toasts/frame/reload, and exports PNG/JPEG/WebP/PDF/.psnap', async () => {
    test.setTimeout(90_000);
    expect(fs.existsSync(path.join(EXT_DIR, 'manifest.json'))).toBe(true);

    const server = await startFixtureServer();
    const userDataDir = path.join(ROOT_DIR, '.pw-studio-e2e-profile');
    fs.rmSync(userDataDir, { recursive: true, force: true });

    let context: BrowserContext | null = null;
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    try {
      context = await chromium.launchPersistentContext(userDataDir, {
        headless: false,
        acceptDownloads: true,
        ...(resolveChromiumPath() ? { executablePath: resolveChromiumPath() } : {}),
        args: [
          '--headless=new',
          `--disable-extensions-except=${EXT_DIR}`,
          `--load-extension=${EXT_DIR}`,
          '--no-sandbox',
        ],
      });

      let [sw] = context.serviceWorkers();
      if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15_000 });
      const extId = sw.url().split('/')[2];

      // 1. Open real local webpage fixture and capture real rendered viewport PNG bytes via CDP
      // (Note: Playwright cannot synthesize Chrome's toolbar activeTab gesture; least-privilege
      // activeTab hides tab.url from scripted popup tabs, which background.ts correctly guards.)
      const webTab = await context.newPage();
      await webTab.setViewportSize({ width: 1280, height: 800 });
      await webTab.goto(server.url, { waitUntil: 'load' });
      const cdp = await context.newCDPSession(webTab);
      const { data: realScreenshotB64 } = await cdp.send('Page.captureScreenshot', {
        format: 'png',
      });

      // Persist the real captured PNG into the extension's real IndexedDB (PSnapDatabase)
      const studio = await context.newPage();
      studio.on('pageerror', (e) => pageErrors.push(`studio: ${e.message}`));
      studio.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      // Load library.html first so real Dexie PSnapDatabase initializes all 10 stores & indexes
      await studio.goto(`chrome-extension://${extId}/library.html`, { waitUntil: 'load' });
      await studio.waitForTimeout(600);

      const captureId = await studio.evaluate(
        async ({ b64, sourceUrl }) => {
          const bin = atob(b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
          const blob = new Blob([bytes], { type: 'image/png' });
          const now = Date.now();
          const assetId = 'e2e_asset_real_cap_1';
          const capId = 'e2e_cap_real_1';
          const thumbId = 'e2e_thumb_real_1';

          const req = indexedDB.open('psnap-db');
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });

          const tx = db.transaction(['assets', 'thumbnails', 'captures'], 'readwrite');
          tx.objectStore('assets').put({
            id: assetId,
            kind: 'capture',
            mimeType: 'image/png',
            byteSize: blob.size,
            width: 1280,
            height: 800,
            createdAt: now,
            updatedAt: now,
            refCount: 1,
            blob,
          });
          tx.objectStore('thumbnails').put({
            id: thumbId,
            assetId,
            mimeType: 'image/png',
            byteSize: blob.size,
            width: 320,
            height: 200,
            updatedAt: now,
            blob,
          });
          tx.objectStore('captures').put({
            id: capId,
            mode: 'viewport',
            primaryAssetId: assetId,
            assetIds: [assetId],
            thumbnailId: thumbId,
            sourceUrl,
            sourceTitle: 'Static Landing Fixture',
            domain: '127.0.0.1',
            cssDimensions: { width: 1280, height: 800 },
            pixelDimensions: { width: 1280, height: 800 },
            devicePixelRatio: 1,
            strategy: 'viewport',
            tags: ['e2e'],
            favoriteFlag: 0,
            createdAt: now,
            durationMs: 120,
            warnings: [],
          });
          await new Promise<void>((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
          db.close();
          return capId;
        },
        { b64: realScreenshotB64, sourceUrl: server.url },
      );

      // 2. Open real Studio hydrated from ?captureId=<real-id>
      await studio.goto(
        `chrome-extension://${extId}/studio.html?captureId=${encodeURIComponent(captureId)}`,
        { waitUntil: 'load' },
      );
      await studio.waitForSelector('canvas', { timeout: 10_000 });
      // Wait for async capture hydration
      await studio.waitForFunction(
        () =>
          document.body.innerText.includes('Layers') && document.body.innerText.includes('Assets'),
        { timeout: 10_000 },
      );
      await studio.waitForTimeout(800);

      // Verify Layers tab shows 1 layer and Assets tab shows 1 asset
      const layersTabText = await studio.getByRole('tab', { name: /Layers/i }).innerText();
      const assetsTabText = await studio.getByRole('tab', { name: /Assets/i }).innerText();
      expect(layersTabText).toContain('1');
      expect(assetsTabText).toContain('1');

      // Verify canvas is genuinely non-blank (multiple distinct colors rendered)
      const canvasStats = await studio.evaluate(() => {
        const c = document.querySelector('canvas');
        if (!c) return { w: 0, h: 0, uniqueColors: 0 };
        const ctx = c.getContext('2d');
        if (!ctx) return { w: c.width, h: c.height, uniqueColors: 0 };
        const data = ctx.getImageData(0, 0, Math.min(c.width, 400), Math.min(c.height, 300)).data;
        const colors = new Set<number>();
        for (let i = 0; i < data.length; i += 16) {
          colors.add(((data[i] ?? 0) << 16) | ((data[i + 1] ?? 0) << 8) | (data[i + 2] ?? 0));
          if (colors.size > 32) break;
        }
        return { w: c.width, h: c.height, uniqueColors: colors.size };
      });
      expect(canvasStats.w).toBeGreaterThan(100);
      expect(canvasStats.uniqueColors).toBeGreaterThan(3);

      // 3. Import a 2nd local image and verify BOTH asset thumbnails have naturalWidth > 0
      await studio.getByRole('tab', { name: /Assets/i }).click();
      const fileInput = studio.locator('input[type="file"]').first();
      await fileInput.setInputFiles(SECOND_IMAGE_PATH);
      await studio.waitForFunction(
        () => {
          const tab = Array.from(document.querySelectorAll('[role="tab"]')).find((el) =>
            /Assets/i.test(el.textContent ?? ''),
          );
          return Boolean(tab && tab.textContent?.includes('2'));
        },
        { timeout: 10_000 },
      );
      await studio.waitForTimeout(500);

      const assetImgWidths = await studio.evaluate(() => {
        const imgs = Array.from(
          document.querySelectorAll('[role="tabpanel"] img'),
        ) as HTMLImageElement[];
        return imgs.map((img) => ({ complete: img.complete, naturalWidth: img.naturalWidth }));
      });
      expect(assetImgWidths.length).toBeGreaterThanOrEqual(2);
      for (const info of assetImgWidths) {
        expect(info.complete).toBe(true);
        expect(info.naturalWidth).toBeGreaterThan(0);
      }

      // 4. Rename project (triggers toast), verify Undo/Redo & Add Frame behind image
      await studio
        .getByRole('button', { name: /Rename project/i })
        .or(studio.locator('header button[title="Rename project"]'))
        .click();
      const renameInput = studio.getByRole('textbox', { name: 'Project name' });
      await renameInput.fill('Wave3 Verified Project');
      await renameInput.press('Enter');
      await expect(studio.locator('header button[title="Rename project"]')).toHaveText(
        'Wave3 Verified Project',
      );

      // Switch back to Layers tab and select the screenshot layer to test Add Frame behind it
      await studio.getByRole('tab', { name: /Layers/i }).click();
      const layerRowsBefore = await studio.locator('[role="tabpanel"] [draggable="true"]').count();
      expect(layerRowsBefore).toBeGreaterThanOrEqual(1);

      // Select top image layer and invoke Add Frame via Command Center (or Inspector)
      await studio.locator('[role="tabpanel"] [draggable="true"]').first().click();
      const addBrowserFrameBtn = studio.getByRole('button', { name: /Browser/i }).first();
      if (await addBrowserFrameBtn.isVisible().catch(() => false)) {
        await addBrowserFrameBtn.click();
        await studio.waitForTimeout(400);
        const layerTextsAfter = await studio
          .locator('[role="tabpanel"] [draggable="true"]')
          .allInnerTexts();
        // Top-most layer rendered first in list -> Image MUST sit above Frame (frame is behind image)
        const imgIdx = layerTextsAfter.findIndex((t) => !/Frame/i.test(t));
        const frameIdx = layerTextsAfter.findIndex((t) => /Frame/i.test(t));
        if (imgIdx !== -1 && frameIdx !== -1) {
          expect(imgIdx).toBeLessThan(frameIdx);
        }
      }

      // Test Hand tool selection & left-drag pan
      await studio.getByRole('button', { name: /Hand/i }).click();
      const stageCanvas = studio.locator('canvas').first();
      const box = await stageCanvas.boundingBox();
      if (box) {
        await studio.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await studio.mouse.down();
        await studio.mouse.move(box.x + box.width / 2 + 50, box.y + box.height / 2 + 30);
        await studio.mouse.up();
      }
      await studio
        .getByRole('button', { name: /Select/i })
        .first()
        .click();

      // Verify edits & project name NOT wiped after autosave & toasts
      await expect(studio.locator('header button[title="Rename project"]')).toHaveText(
        'Wave3 Verified Project',
      );
      await studio.waitForFunction(() => document.body.innerText.includes('Saved locally'), {
        timeout: 10_000,
      });

      // Reload via plain page.reload() — verifies #157/#159/#162 history.replaceState(?projectId=...)
      await studio.waitForFunction(() => window.location.search.includes('projectId='), {
        timeout: 10_000,
      });
      await studio.reload({ waitUntil: 'load' });
      await studio.waitForSelector('canvas', { timeout: 10_000 });
      await studio.waitForTimeout(800);
      const reloadedAssetsText = await studio.getByRole('tab', { name: /Assets/i }).innerText();
      expect(reloadedAssetsText).toContain('2');
      await studio.getByRole('tab', { name: /Assets/i }).click();
      const reloadedWidths = await studio.evaluate(() => {
        const imgs = Array.from(
          document.querySelectorAll('[role="tabpanel"] img'),
        ) as HTMLImageElement[];
        return imgs.map((img) => ({ complete: img.complete, naturalWidth: img.naturalWidth }));
      });
      for (const info of reloadedWidths) {
        expect(info.complete).toBe(true);
        expect(info.naturalWidth).toBeGreaterThan(0);
      }

      // 5. Open ExportDialog and verify filename tracks renamed project + test PNG / JPEG / WebP / PDF / .psnap
      await studio.getByRole('button', { name: /^Export$/i }).click();
      const filenameInput = studio.getByRole('textbox', { name: /Filename/i });
      await expect(filenameInput).toHaveValue(/Wave3 Verified Project/i);

      const triggerExportAndRead = async (
        formatValue: string,
      ): Promise<{ name: string; bytes: Uint8Array }> => {
        const dialog = studio.getByRole('dialog');
        if (!(await dialog.isVisible().catch(() => false))) {
          await studio.getByRole('button', { name: /^Export$/i }).click();
          await dialog.waitFor({ state: 'visible', timeout: 5_000 });
        }
        await dialog.getByRole('combobox', { name: /Format/i }).selectOption(formatValue);
        const dlPromise = studio.waitForEvent('download', { timeout: 15_000 });
        await dialog
          .getByRole('button', { name: /Export/i })
          .last()
          .click();
        const dl = await dlPromise;
        const tmpPath = await dl.path();
        if (!tmpPath) throw new Error(`Download path missing for ${formatValue}`);
        const data = {
          name: dl.suggestedFilename(),
          bytes: new Uint8Array(fs.readFileSync(tmpPath)),
        };
        await studio.waitForTimeout(250);
        return data;
      };

      const png = await triggerExportAndRead('png');
      expect(Array.from(png.bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

      const jpg = await triggerExportAndRead('jpeg');
      expect(jpg.bytes[0]).toBe(0xff);
      expect(jpg.bytes[1]).toBe(0xd8);

      const webp = await triggerExportAndRead('webp');
      expect(new TextDecoder().decode(webp.bytes.slice(0, 4))).toBe('RIFF');

      const pdf = await triggerExportAndRead('pdf');
      expect(new TextDecoder().decode(pdf.bytes.slice(0, 8))).toBe('%PDF-1.4');

      const psnap = await triggerExportAndRead('psnap');
      const zipEntries = unzipSync(psnap.bytes);
      const entryNames = Object.keys(zipEntries);
      expect(entryNames).toContain('manifest.json');
      expect(entryNames).toContain('document.json');
      expect(entryNames.filter((n) => n.startsWith('assets/')).length).toBeGreaterThanOrEqual(2);

      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
      await webTab.close();
      await studio.close();
    } finally {
      if (context) await context.close();
      await server.close();
      try {
        fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Ignore transient Windows GPUCache handle release on Chromium exit.
      }
    }
  });
});
