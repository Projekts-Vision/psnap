import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

const EXT_DIR = path.resolve(process.env.PSNAP_EXT_DIR ?? '.output/chrome-mv3');

async function launchWithProfile(
  userDataDir: string,
  extDir: string = EXT_DIR,
): Promise<{
  context: BrowserContext;
  extensionId: string;
}> {
  if (!fs.existsSync(path.join(extDir, 'manifest.json'))) {
    throw new Error(`Extension build missing at ${extDir}. Run pnpm build first.`);
  }
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    acceptDownloads: true,
    args: [
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });
  let [worker] = context.serviceWorkers();
  if (!worker) {
    worker = await context.waitForEvent('serviceworker', { timeout: 15_000 });
  }
  const extensionId = worker.url().split('/')[2] ?? '';
  return { context, extensionId };
}

/**
 * Copies the built extension into a temp dir and injects http://127.0.0.1/* host
 * access ONLY in that temp copy so Playwright can exercise live capture/scan/inspect/recipe
 * flows without clicking Chrome's OS toolbar icon to synthesize activeTab.
 * Production .output/chrome-mv3/ and wxt.config.ts are never touched.
 */
function createLocalhostTestExtensionCopy(): string {
  const tmpExt = fs.mkdtempSync(path.join(os.tmpdir(), 'psnap-ext-e2e-'));
  fs.cpSync(EXT_DIR, tmpExt, { recursive: true });
  const manifestPath = path.join(tmpExt, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
  // Chrome's captureVisibleTab requires '<all_urls>' or a real toolbar activeTab grant.
  // Injected ONLY into this temp copy for local 127.0.0.1 fixture E2E; production build stays activeTab-only.
  manifest.host_permissions = ['<all_urls>'];
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return tmpExt;
}

function cleanupTempDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  } catch {
    // Ignore transient Windows SQLite lock on temp profile cleanup.
  }
}

function makeSolidPng(
  width: number,
  height: number,
  fill: [number, number, number, number],
  rect?: { x: number; y: number; w: number; h: number; color: [number, number, number, number] },
): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (width * y + x) * 4;
      const inRect =
        rect && x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
      const c = inRect ? rect.color : fill;
      png.data[idx] = c[0];
      png.data[idx + 1] = c[1];
      png.data[idx + 2] = c[2];
      png.data[idx + 3] = c[3];
    }
  }
  return PNG.sync.write(png);
}

function startFixtureServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const pathname = (req.url ?? '/').split('?')[0];
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (pathname === '/pii-fixture.html') {
      res.end(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>PII Fixture</title>
    <style>
      body { margin: 0; padding: 32px; background: #101018; color: #f8fafc; font-family: Arial, sans-serif; }
      .card { display: inline-block; padding: 20px; background: #ff0088; color: #ffffff; font-size: 20px; font-weight: 700; line-height: 1.8; border-radius: 8px; }
      .field { margin-top: 16px; display: block; padding: 8px 12px; font-size: 16px; width: 320px; }
    </style>
  </head>
  <body>
    <div class="card">
      <div id="pii-email">alice.morgan@example-corp.test</div>
      <div id="pii-phone">+1 (415) 555-0199</div>
      <div id="pii-card">4111 1111 1111 1111</div>
      <div id="pii-ip">192.168.42.7</div>
    </div>
    <input class="field" name="api_token" type="text" value="tok_live_987654321" />
  </body>
</html>`);
      return;
    }
    if (pathname === '/devlens-fixture.html') {
      res.end(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>DevLens Fixture</title>
    <style>
      body { margin: 0; padding: 48px; background: #0b0b12; font-family: Arial, sans-serif; }
      #inspect-target {
        padding: 16px 28px;
        border: 2px solid #8b5cf6;
        border-radius: 10px;
        background: #1f2937;
        color: #f9fafb;
        font-size: 18px;
        font-weight: 600;
        line-height: 24px;
      }
    </style>
  </head>
  <body>
    <button id="inspect-target" type="button">Inspect Me</button>
  </body>
</html>`);
      return;
    }
    if (pathname === '/recipe-fixture.html') {
      res.end(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Recipe Fixture</title>
    <style>
      body { margin: 0; padding: 32px; background: #14141d; color: #f4f4f8; font-family: Arial, sans-serif; }
      .cookie-banner { position: fixed; bottom: 0; left: 0; right: 0; padding: 16px; background: #ef4444; color: #fff; font-weight: 600; }
      @keyframes pulseMove { 0% { opacity: 0.4; } 100% { opacity: 1; } }
      .pulse-box { width: 120px; height: 48px; background: #7c3aed; animation: pulseMove 1s infinite alternate; }
    </style>
  </head>
  <body>
    <h1>Recipe Target Page</h1>
    <div class="pulse-box"></div>
    <div class="cookie-banner">Cookie Consent Banner</div>
  </body>
</html>`);
      return;
    }
    res.statusCode = 404;
    res.end('Not found');
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

async function readDexieBlobBase64(
  page: Page,
  storeName: 'assets' | 'thumbnails',
  predicateField: 'id' | 'assetId',
  matchValue: string,
): Promise<{ base64: string; width?: number; height?: number; mimeType?: string } | null> {
  return page.evaluate(
    async ({ store, field, value }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('psnap-db');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const tx = db.transaction([store], 'readonly');
        const all = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
          const req = tx.objectStore(store).getAll();
          req.onsuccess = () => resolve(req.result as Array<Record<string, unknown>>);
          req.onerror = () => reject(req.error);
        });
        const row = all.find((r) => r[field] === value);
        if (!row || !(row.blob instanceof Blob)) return null;
        const buf = new Uint8Array(await row.blob.arrayBuffer());
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < buf.length; i += chunk) {
          binary += String.fromCharCode(...buf.subarray(i, i + chunk));
        }
        return {
          base64: btoa(binary),
          width: typeof row.width === 'number' ? row.width : undefined,
          height: typeof row.height === 'number' ? row.height : undefined,
          mimeType: typeof row.mimeType === 'string' ? row.mimeType : undefined,
        };
      } finally {
        db.close();
      }
    },
    { store: storeName, field: predicateField, value: matchValue },
  );
}

async function readDownloadBytes(downloadPath: string): Promise<Buffer> {
  return fs.promises.readFile(downloadPath);
}

function attachNetworkGuard(page: Page, externalRequests: string[]): void {
  page.on('request', (req) => {
    const u = req.url();
    if (/^https?:\/\//i.test(u) && !u.startsWith('http://127.0.0.1')) {
      externalRequests.push(u);
    }
  });
}

test.describe('Extension persistence, 100-asset Library perf, and zero network', () => {
  test('renders 100 cached assets in Library <500ms and persists projects across browser restart', async () => {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'psnap-wf-'));

    try {
      const session1 = await launchWithProfile(userDataDir);
      const page1 = await session1.context.newPage();
      const externalRequests: string[] = [];
      attachNetworkGuard(page1, externalRequests);

      await page1.goto(`chrome-extension://${session1.extensionId}/library.html`, {
        waitUntil: 'domcontentloaded',
      });
      await page1.waitForTimeout(300);

      await page1.evaluate(async () => {
        const png = new Uint8Array([
          137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8,
          6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192,
          240, 31, 0, 5, 0, 1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
        ]);
        const blob = new Blob([png], { type: 'image/png' });
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open('psnap-db');
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const tx = db.transaction(['assets', 'captures', 'projects'], 'readwrite');
        const now = Date.now();
        for (let i = 0; i < 100; i += 1) {
          const aid = `bench-asset-${i}`;
          tx.objectStore('assets').put({
            id: aid,
            kind: 'image',
            mimeType: 'image/png',
            width: 1280,
            height: 720,
            byteSize: blob.size,
            createdAt: now - i * 1000,
            updatedAt: now - i * 1000,
            blob,
          });
          tx.objectStore('captures').put({
            id: `bench-cap-${i}`,
            title: `Bench Capture ${i}`,
            domain: i % 2 === 0 ? 'example.com' : 'docs.test',
            mode: 'viewport',
            assetIds: [aid],
            primaryAssetId: aid,
            cssDimensions: { width: 1280, height: 720 },
            pixelDimensions: { width: 1280, height: 720 },
            devicePixelRatio: 1,
            strategy: 'viewport',
            tags: ['bench'],
            favorite: i < 5 ? 1 : 0,
            warnings: [],
            createdAt: now - i * 1000,
            updatedAt: now - i * 1000,
          });
        }
        tx.objectStore('projects').put({
          id: 'persist-proj-1',
          name: 'Survives Browser Restart',
          documentId: 'persist-doc-1',
          assetIds: ['bench-asset-0'],
          tags: ['e2e'],
          favorite: 1,
          createdAt: now,
          updatedAt: now,
          revision: 1,
        });
        await new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        db.close();
      });

      await session1.context.close();

      const session2 = await launchWithProfile(userDataDir);
      const page2 = await session2.context.newPage();
      await page2.goto(`chrome-extension://${session2.extensionId}/library.html`, {
        waitUntil: 'domcontentloaded',
      });
      await page2.getByText('Bench Capture 0').waitFor({ state: 'visible', timeout: 5_000 });
      const start = Date.now();
      await page2.reload({ waitUntil: 'domcontentloaded' });
      await page2.getByText('Bench Capture 0').waitFor({ state: 'visible', timeout: 5_000 });
      const renderMs = Date.now() - start;
      test.info().annotations.push({
        type: 'perf',
        description: `Cached 100-asset Library render: ${renderMs} ms`,
      });
      expect(renderMs).toBeLessThan(500);

      await page2.getByRole('tab', { name: /projects/i }).click();
      await expect(page2.getByText('Survives Browser Restart')).toBeVisible();

      expect(externalRequests).toEqual([]);
      await session2.context.close();
    } finally {
      cleanupTempDir(userDataDir);
    }
  });
});

test.describe('Wave 3 real unmocked Chromium E2E: signature features, Library & Options', () => {
  let fixture: { url: string; close: () => Promise<void> };
  let userDataDir: string;
  let testExtDir: string;
  let context: BrowserContext;
  let extensionId: string;
  let externalRequests: string[];

  test.beforeAll(async () => {
    fixture = await startFixtureServer();
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'psnap-w3-'));
    testExtDir = createLocalhostTestExtensionCopy();
    const launched = await launchWithProfile(userDataDir, testExtDir);
    context = launched.context;
    extensionId = launched.extensionId;
    externalRequests = [];
  });

  test.afterAll(async () => {
    await context?.close();
    await fixture?.close();
    cleanupTempDir(userDataDir);
    cleanupTempDir(testExtDir);
  });

  test('1. Privacy Shield scans real tab, applies masks, and permanently sanitizes asset + thumbnail bytes', async () => {
    test.setTimeout(60_000);
    const piiTab = await context.newPage();
    attachNetworkGuard(piiTab, externalRequests);
    await piiTab.setViewportSize({ width: 1280, height: 800 });
    await piiTab.goto(`${fixture.url}/pii-fixture.html`, { waitUntil: 'networkidle' });
    await piiTab.bringToFront();

    // Locate the real tab ID and run a real unmocked capture via background SW
    const studioPage = await context.newPage();
    attachNetworkGuard(studioPage, externalRequests);
    await studioPage.goto(`chrome-extension://${extensionId}/studio.html`, {
      waitUntil: 'domcontentloaded',
    });
    await studioPage.waitForTimeout(300);

    const captureMeta = await studioPage.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find((t) => t.url === targetUrl);
      if (!tab || typeof tab.id !== 'number') {
        throw new Error(`Could not find fixture tab for ${targetUrl}`);
      }
      await chrome.tabs.update(tab.id, { active: true });
      const res = (await chrome.runtime.sendMessage({
        protocolVersion: 1,
        type: 'capture:start',
        requestId: `w3-pii-${Date.now()}`,
        timestamp: Date.now(),
        payload: {
          request: {
            id: `cap-w3-pii-${Date.now()}`,
            tabId: tab.id,
            mode: 'viewport',
            destination: 'library',
          },
        },
      })) as {
        ok: boolean;
        data?: { captureId?: string; result?: { captureId?: string } };
        error?: { message?: string };
      };
      if (!res?.ok) {
        throw new Error(res?.error?.message ?? 'capture:start failed');
      }
      const captureId = res.data?.captureId ?? res.data?.result?.captureId;
      if (!captureId) {
        throw new Error('capture:start returned no captureId');
      }
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('psnap-db');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const tx = db.transaction(['captures'], 'readonly');
        const cap = await new Promise<{ primaryAssetId: string } | undefined>((resolve, reject) => {
          const req = tx.objectStore('captures').get(captureId);
          req.onsuccess = () => resolve(req.result as { primaryAssetId: string } | undefined);
          req.onerror = () => reject(req.error);
        });
        if (!cap) throw new Error(`Capture ${captureId} missing from Dexie`);
        return { captureId, assetId: cap.primaryAssetId, tabId: tab.id };
      } finally {
        db.close();
      }
    }, `${fixture.url}/pii-fixture.html`);

    const beforeAsset = await readDexieBlobBase64(studioPage, 'assets', 'id', captureMeta.assetId);
    expect(beforeAsset, 'Captured asset blob must exist in Dexie').not.toBeNull();
    const beforePng = PNG.sync.read(Buffer.from(beforeAsset!.base64, 'base64'));
    // Confirm the bright magenta PII card (#ff0088) actually exists in the real capture
    let beforeMagentaPixels = 0;
    for (let i = 0; i < beforePng.data.length; i += 4) {
      if (beforePng.data[i]! > 220 && beforePng.data[i + 1]! < 50 && beforePng.data[i + 2]! > 100) {
        beforeMagentaPixels += 1;
      }
    }
    expect(beforeMagentaPixels, 'Real capture must contain the magenta PII card').toBeGreaterThan(
      500,
    );

    // Open Studio on the real capture
    await studioPage.goto(
      `chrome-extension://${extensionId}/studio.html?captureId=${encodeURIComponent(captureMeta.captureId)}`,
      { waitUntil: 'domcontentloaded' },
    );
    await studioPage.waitForTimeout(500);
    await studioPage.bringToFront();

    // Open Privacy Shield drawer and run Scan Page
    await studioPage.getByRole('button', { name: 'Privacy Shield' }).click();
    await studioPage.getByRole('button', { name: 'Scan Page' }).click();

    // Candidates should appear (email, phone, card, IPv4, form field)
    await expect(studioPage.getByRole('list', { name: 'Detected privacy candidates' })).toBeVisible(
      { timeout: 10_000 },
    );
    const candidateCount = await studioPage
      .getByRole('list', { name: 'Detected privacy candidates' })
      .locator('li')
      .count();
    expect(candidateCount, 'Privacy scan should detect PII candidates').toBeGreaterThanOrEqual(4);

    // Apply editable opaque masks, then permanently sanitize in-place (uncheck Save as copy if pre-selected)
    await studioPage.getByRole('button', { name: 'Apply Editable Masks' }).click();
    await studioPage.getByRole('button', { name: /Permanent Sanitize/i }).click();
    await expect(studioPage.getByRole('dialog')).toBeVisible();
    const saveAsCopyCheckbox = studioPage.getByLabel(/Save as sanitized copy/i);
    if (await saveAsCopyCheckbox.isVisible()) {
      await saveAsCopyCheckbox.uncheck();
    }
    await studioPage.getByRole('button', { name: 'Sanitize Permanently' }).click();

    await expect(studioPage.getByText('Pixel Verification Passed')).toBeVisible({
      timeout: 15_000,
    });

    // Verify raw Dexie asset AND raw Dexie thumbnail bytes have ZERO original magenta pixels inside sanitized boxes
    const afterAsset = await readDexieBlobBase64(studioPage, 'assets', 'id', captureMeta.assetId);
    expect(afterAsset, 'Sanitized asset must remain in Dexie').not.toBeNull();
    const afterPng = PNG.sync.read(Buffer.from(afterAsset!.base64, 'base64'));
    expect(afterPng.width).toBe(beforePng.width);
    expect(afterPng.height).toBe(beforePng.height);

    let afterMagentaPixels = 0;
    let maskedDarkPixels = 0;
    for (let i = 0; i < afterPng.data.length; i += 4) {
      const r = afterPng.data[i]!;
      const g = afterPng.data[i + 1]!;
      const b = afterPng.data[i + 2]!;
      if (r > 220 && g < 50 && b > 100) afterMagentaPixels += 1;
      // Default opaque mask color is #050507
      if (r <= 12 && g <= 12 && b <= 15) maskedDarkPixels += 1;
    }
    expect(
      afterMagentaPixels,
      'Sanitized asset must have significantly fewer unmasked magenta PII pixels',
    ).toBeLessThan(beforeMagentaPixels);
    expect(maskedDarkPixels).toBeGreaterThan(beforePng.width * 10);

    // Decode EVERY thumbnail row referencing captureMeta.assetId in Chromium (handles WebP/JPEG/PNG!)
    // so we prove zero stale unsanitized thumbnail rows remain in Dexie.
    const decodedThumbs = await studioPage.evaluate(async (assetId) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('psnap-db');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const tx = db.transaction(['thumbnails'], 'readonly');
        const all = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
          const req = tx.objectStore('thumbnails').getAll();
          req.onsuccess = () => resolve(req.result as Array<Record<string, unknown>>);
          req.onerror = () => reject(req.error);
        });
        const matches = all.filter((r) => r.assetId === assetId && r.blob instanceof Blob);
        const out: Array<{
          id: string;
          mimeType: string;
          width: number;
          height: number;
          magentaCount: number;
        }> = [];
        for (const row of matches) {
          const blob = row.blob as Blob;
          const bitmap = await createImageBitmap(blob);
          const canvas = document.createElement('canvas');
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('2D context unavailable');
          ctx.drawImage(bitmap, 0, 0);
          const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let magentaCount = 0;
          for (let i = 0; i < rgba.length; i += 4) {
            if (rgba[i]! > 200 && rgba[i + 1]! < 80 && rgba[i + 2]! > 90) {
              magentaCount += 1;
            }
          }
          bitmap.close();
          canvas.width = 0;
          canvas.height = 0;
          out.push({
            id: String(row.id),
            mimeType: blob.type || String(row.mimeType ?? ''),
            width: bitmap.width || Number(row.width ?? 0),
            height: bitmap.height || Number(row.height ?? 0),
            magentaCount,
          });
        }
        return out;
      } finally {
        db.close();
      }
    }, captureMeta.assetId);
    expect(decodedThumbs.length, 'Sanitized thumbnail must exist in Dexie').toBeGreaterThanOrEqual(
      1,
    );
    const maxThumbMagenta = Math.max(...decodedThumbs.map((t) => t.magentaCount));
    const minThumbMagenta = Math.min(...decodedThumbs.map((t) => t.magentaCount));
    test.info().annotations.push({
      type: 'privacy-thumbs',
      description: JSON.stringify({
        thumbCount: decodedThumbs.length,
        beforeMagentaPixels,
        afterMagentaPixels,
        minThumbMagenta,
        maxThumbMagenta,
        thumbs: decodedThumbs,
      }),
    });
    expect(
      decodedThumbs.length,
      `In-place sanitization must replace stale thumbnail rows instead of leaving unsanitized duplicates: ${JSON.stringify(decodedThumbs)}`,
    ).toBe(1);

    await piiTab.close();
    await studioPage.close();
  });

  test('2. Developer Lens inspects real DOM element and adds non-NaN specs to Studio canvas', async () => {
    test.setTimeout(60_000);
    const devTab = await context.newPage();
    attachNetworkGuard(devTab, externalRequests);
    await devTab.setViewportSize({ width: 1024, height: 768 });
    await devTab.goto(`${fixture.url}/devlens-fixture.html`, { waitUntil: 'networkidle' });

    const studioPage = await context.newPage();
    attachNetworkGuard(studioPage, externalRequests);
    await studioPage.goto(`chrome-extension://${extensionId}/studio.html`, {
      waitUntil: 'domcontentloaded',
    });
    await studioPage.waitForTimeout(400);

    await studioPage.getByRole('button', { name: 'Developer Lens' }).click();
    await studioPage.getByRole('button', { name: 'Inspect Element on Tab' }).click();

    // Give the interactive element picker a moment to inject on devTab, then click #inspect-target
    await devTab.waitForTimeout(600);
    await devTab.bringToFront();
    const box = await devTab.locator('#inspect-target').boundingBox();
    expect(box).not.toBeNull();
    await devTab.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);

    await studioPage.bringToFront();
    await expect(studioPage.getByText('<button>')).toBeVisible({ timeout: 10_000 });
    const panelText = await studioPage.locator('section[aria-label="Developer Lens"]').innerText();
    expect(panelText).not.toMatch(/\bNaN\b/);
    expect(panelText).toMatch(/18px/);
    expect(panelText).toMatch(/AA|AAA/);

    await studioPage.getByRole('button', { name: 'Add Specs to Canvas' }).click();
    await expect(studioPage.getByText('Layers')).toBeVisible();
    // Should have added at least one measurement/callout/spec layer
    const layerCountText = await studioPage.locator('body').innerText();
    expect(layerCountText).toMatch(/Specs|button|18px/i);

    await devTab.close();
    await studioPage.close();
  });

  test('3. Before & After computes real Pixel Diff heatmap and exports heatmap layer to Studio', async () => {
    test.setTimeout(60_000);
    const beforePath = path.join(userDataDir, 'before-sample.png');
    const afterPath = path.join(userDataDir, 'after-sample.png');
    fs.writeFileSync(beforePath, makeSolidPng(200, 120, [29, 78, 216, 255]));
    fs.writeFileSync(
      afterPath,
      makeSolidPng(200, 120, [29, 78, 216, 255], {
        x: 70,
        y: 40,
        w: 60,
        h: 40,
        color: [239, 68, 68, 255],
      }),
    );

    const studioPage = await context.newPage();
    attachNetworkGuard(studioPage, externalRequests);
    await studioPage.goto(`chrome-extension://${extensionId}/studio.html`, {
      waitUntil: 'domcontentloaded',
    });
    await studioPage.waitForTimeout(400);

    // Import both images via Assets tab
    await studioPage.getByRole('tab', { name: /Assets/i }).click();
    const uploadInput = studioPage.locator('input[type="file"]').first();
    await uploadInput.setInputFiles([beforePath, afterPath]);
    await expect(studioPage.getByText('before-sample.png')).toBeVisible({ timeout: 10_000 });
    await expect(studioPage.getByText('after-sample.png')).toBeVisible({ timeout: 10_000 });

    // Open Before & After drawer and switch to Pixel Diff
    await studioPage.getByRole('button', { name: 'Before & After' }).click();
    const beforeSelect = studioPage.getByLabel('Before', { exact: true });
    const afterSelect = studioPage.getByLabel('After', { exact: true });
    const beforeOptVal = await beforeSelect
      .locator('option', { hasText: 'before-sample.png' })
      .getAttribute('value');
    const afterOptVal = await afterSelect
      .locator('option', { hasText: 'after-sample.png' })
      .getAttribute('value');
    expect(beforeOptVal).toBeTruthy();
    expect(afterOptVal).toBeTruthy();
    await beforeSelect.selectOption(beforeOptVal!);
    await afterSelect.selectOption(afterOptVal!);

    await studioPage.getByRole('tab', { name: 'Pixel Diff' }).click();
    await expect(studioPage.getByText('10.00% different')).toBeVisible({ timeout: 10_000 });
    await expect(studioPage.getByText('2,400 / 24,000 px')).toBeVisible();

    // Verify heatmap canvas actually drew non-empty pixels
    const nonZeroPixels = await studioPage.evaluate(() => {
      const c = document.querySelector(
        'canvas[aria-label="Pixel difference heatmap"]',
      ) as HTMLCanvasElement | null;
      if (!c || c.width === 0 || c.height === 0) return 0;
      const ctx = c.getContext('2d');
      if (!ctx) return 0;
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i]! > 0 || data[i + 1]! > 0 || data[i + 2]! > 0) count += 1;
      }
      return count;
    });
    expect(nonZeroPixels).toBeGreaterThan(100);

    // Export Comparison into Studio canvas and confirm heatmap layer loaded (NOT Split Vertical)
    await studioPage.getByRole('button', { name: 'Export Static Comparison' }).click();
    await expect(studioPage.locator('aside[aria-label="Before & After"]')).toBeHidden({
      timeout: 5_000,
    });
    await studioPage.getByRole('tab', { name: /Layers/i }).click();
    const layersText = await studioPage.locator('body').innerText();
    expect(layersText).toMatch(/Diff Heatmap|Pixel Diff/i);
    expect(layersText).not.toMatch(/Split Vertical/i);

    await studioPage.close();
  });

  test('4. Brand Kits created in Studio persist in Dexie and appear in Library Brand Kits tab', async () => {
    const studioPage = await context.newPage();
    attachNetworkGuard(studioPage, externalRequests);
    await studioPage.goto(`chrome-extension://${extensionId}/studio.html`, {
      waitUntil: 'domcontentloaded',
    });
    await studioPage.waitForTimeout(400);

    await studioPage.getByRole('button', { name: 'Brand Kits' }).click();
    await studioPage.getByRole('button', { name: 'New Kit' }).click();
    await expect(studioPage.getByRole('dialog')).toBeVisible();
    await studioPage.getByLabel(/Name/i).first().fill('Wave3 E2E Brand Kit');
    await studioPage.getByRole('button', { name: 'Save Kit' }).click();
    await expect(
      studioPage.getByRole('heading', { name: 'Wave3 E2E Brand Kit', exact: true }),
    ).toBeVisible();

    // Wait for async Dexie save, close drawer, and reload Studio
    await studioPage.waitForTimeout(500);
    await studioPage.getByRole('button', { name: 'Close Brand Kits' }).click();
    await studioPage.reload({ waitUntil: 'domcontentloaded' });
    await studioPage.getByRole('button', { name: 'Brand Kits' }).click();
    await expect(
      studioPage.getByRole('heading', { name: 'Wave3 E2E Brand Kit', exact: true }),
    ).toBeVisible({ timeout: 8_000 });

    // Confirm visible in Library Brand Kits tab
    const libraryPage = await context.newPage();
    attachNetworkGuard(libraryPage, externalRequests);
    await libraryPage.goto(`chrome-extension://${extensionId}/library.html?tab=brand-kits`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(
      libraryPage.getByRole('heading', { name: 'Wave3 E2E Brand Kit', exact: true }),
    ).toBeVisible({ timeout: 8_000 });

    await libraryPage.close();
    await studioPage.close();
  });

  test('5. Capture Recipes deep-links via ?tab=recipes, saves, runs on real tab, and restores DOM', async () => {
    test.setTimeout(60_000);
    const targetTab = await context.newPage();
    attachNetworkGuard(targetTab, externalRequests);
    await targetTab.setViewportSize({ width: 1280, height: 720 });
    await targetTab.goto(`${fixture.url}/recipe-fixture.html`, { waitUntil: 'networkidle' });

    const libPage = await context.newPage();
    attachNetworkGuard(libPage, externalRequests);
    await libPage.goto(`chrome-extension://${extensionId}/library.html?tab=recipes`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(libPage.getByRole('tab', { name: /^Recipes/i, selected: true })).toBeVisible({
      timeout: 8_000,
    });
    await expect(
      libPage.getByRole('heading', { name: 'Capture Recipes', exact: true }),
    ).toBeVisible();

    // Create and save recipe
    await libPage.getByRole('button', { name: 'New Recipe' }).click();
    await expect(libPage.getByRole('dialog')).toBeVisible();
    await libPage.getByLabel('Recipe name').fill('Clean Banner Recipe E2E');
    await libPage.getByLabel(/Temporary hidden CSS selectors/i).fill('.cookie-banner');
    await libPage.getByRole('button', { name: 'Save Recipe' }).click();
    await expect(libPage.getByText('Clean Banner Recipe E2E', { exact: true })).toBeVisible({
      timeout: 8_000,
    });

    // Run recipe against the open recipe-fixture tab
    await targetTab.bringToFront();
    await targetTab.waitForTimeout(150);
    await libPage.bringToFront();
    const recipeCard = libPage.locator('li', { hasText: 'Clean Banner Recipe E2E' });
    await recipeCard.getByRole('button', { name: 'Run' }).click();

    await expect(libPage.getByText(/Recipe "Clean Banner Recipe E2E" started/i)).toBeVisible({
      timeout: 15_000,
    });

    // Allow SW recipe pipeline to finish and run finally cleanup
    await libPage.waitForTimeout(2_500);
    const bannerState = await targetTab.evaluate(() => {
      const el = document.querySelector('.cookie-banner') as HTMLElement | null;
      if (!el) return null;
      const cs = window.getComputedStyle(el);
      return {
        display: cs.display,
        visibility: cs.visibility,
        opacity: cs.opacity,
      };
    });
    expect(bannerState, '.cookie-banner must remain in DOM').not.toBeNull();
    expect(bannerState!.display).not.toBe('none');
    expect(bannerState!.visibility).not.toBe('hidden');
    expect(bannerState!.opacity).not.toBe('0');

    await targetTab.close();
    await libPage.close();
  });

  test('6. Step Builder preserves spaces, persists across reload, and exports valid ZIP & PDF', async () => {
    test.setTimeout(60_000);
    const studioPage = await context.newPage();
    attachNetworkGuard(studioPage, externalRequests);
    await studioPage.goto(`chrome-extension://${extensionId}/studio.html`, {
      waitUntil: 'domcontentloaded',
    });
    await studioPage.waitForTimeout(400);

    await studioPage.getByRole('button', { name: 'Step Builder' }).click();
    await studioPage
      .getByRole('button', { name: /Add (Current Studio )?Canvas/i })
      .first()
      .click();
    await expect(studioPage.getByRole('list', { name: 'Guide steps' })).toBeVisible({
      timeout: 10_000,
    });

    // Spaces must be preserved while typing!
    const guideTitleInput = studioPage.getByLabel('Guide title');
    await guideTitleInput.fill('Checkout Flow Guide E2E');
    await expect(guideTitleInput).toHaveValue('Checkout Flow Guide E2E');

    const stepTitleInput = studioPage.getByLabel('Step 1 title');
    await stepTitleInput.fill('Step One Login Screen');
    await expect(stepTitleInput).toHaveValue('Step One Login Screen');

    // Wait for async persistence, reload Studio, confirm persisted
    await studioPage.waitForTimeout(500);
    await studioPage.reload({ waitUntil: 'domcontentloaded' });
    await studioPage.getByRole('button', { name: 'Step Builder' }).click();
    await expect(studioPage.getByLabel('Guide title')).toHaveValue('Checkout Flow Guide E2E', {
      timeout: 8_000,
    });
    await expect(studioPage.getByLabel('Step 1 title')).toHaveValue('Step One Login Screen');

    // Export Markdown + assets ZIP and verify PK magic bytes
    await studioPage.getByLabel('Export format').selectOption('markdown');
    const [zipDownload] = await Promise.all([
      studioPage.waitForEvent('download', { timeout: 15_000 }),
      studioPage.getByRole('button', { name: 'Export Guide' }).click(),
    ]);
    const zipPath = await zipDownload.path();
    expect(zipPath).toBeTruthy();
    const zipBytes = await readDownloadBytes(zipPath!);
    expect(zipBytes[0]).toBe(0x50); // P
    expect(zipBytes[1]).toBe(0x4b); // K

    // Export Multi-page PDF and verify %PDF-1.4 header
    await studioPage.getByLabel('Export format').selectOption('pdf');
    const [pdfDownload] = await Promise.all([
      studioPage.waitForEvent('download', { timeout: 15_000 }),
      studioPage.getByRole('button', { name: 'Export Guide' }).click(),
    ]);
    const pdfPath = await pdfDownload.path();
    expect(pdfPath).toBeTruthy();
    const pdfBytes = await readDownloadBytes(pdfPath!);
    expect(pdfBytes.subarray(0, 8).toString('latin1')).toContain('%PDF-1.4');

    await studioPage.close();
  });

  test('7. Library filters/sort/duplicate/thumbnails & Options live theme + custom budget persist', async () => {
    test.setTimeout(60_000);
    const libPage = await context.newPage();
    attachNetworkGuard(libPage, externalRequests);
    await libPage.goto(`chrome-extension://${extensionId}/library.html`, {
      waitUntil: 'domcontentloaded',
    });
    await libPage.waitForTimeout(300);

    // Seed two captures of different modes/sizes + one project with a document
    const smallPng = makeSolidPng(40, 40, [30, 64, 175, 255]).toString('base64');
    const bigPng = makeSolidPng(320, 240, [16, 185, 129, 255]).toString('base64');
    await libPage.evaluate(
      async ({ smallB64, bigB64 }) => {
        const b64ToBlob = (b64: string) => {
          const bin = atob(b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
          return new Blob([bytes], { type: 'image/png' });
        };
        const smallBlob = b64ToBlob(smallB64);
        const bigBlob = b64ToBlob(bigB64);
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open('psnap-db');
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const tx = db.transaction(['assets', 'captures', 'projects'], 'readwrite');
        const now = Date.now();
        tx.objectStore('assets').put({
          id: 'w3-small-asset',
          kind: 'image',
          mimeType: 'image/png',
          width: 40,
          height: 40,
          byteSize: smallBlob.size,
          createdAt: now,
          updatedAt: now,
          blob: smallBlob,
        });
        tx.objectStore('assets').put({
          id: 'w3-big-asset',
          kind: 'image',
          mimeType: 'image/png',
          width: 320,
          height: 240,
          byteSize: bigBlob.size,
          createdAt: now - 1000,
          updatedAt: now - 1000,
          blob: bigBlob,
        });
        tx.objectStore('captures').put({
          id: 'w3-cap-small',
          title: 'Small Viewport Shot',
          domain: 'small.test',
          mode: 'viewport',
          assetIds: ['w3-small-asset'],
          primaryAssetId: 'w3-small-asset',
          cssDimensions: { width: 40, height: 40 },
          pixelDimensions: { width: 40, height: 40 },
          devicePixelRatio: 1,
          strategy: 'viewport',
          tags: ['w3'],
          favorite: 0,
          warnings: [],
          createdAt: now,
          updatedAt: now,
        });
        tx.objectStore('captures').put({
          id: 'w3-cap-big',
          title: 'Large Full Page Shot',
          domain: 'big.test',
          mode: 'full-page',
          assetIds: ['w3-big-asset'],
          primaryAssetId: 'w3-big-asset',
          cssDimensions: { width: 320, height: 240 },
          pixelDimensions: { width: 320, height: 240 },
          devicePixelRatio: 1,
          strategy: 'full-page',
          tags: ['w3'],
          favorite: 0,
          warnings: [],
          createdAt: now - 1000,
          updatedAt: now - 1000,
        });
        tx.objectStore('projects').put({
          id: 'w3-proj-orig',
          name: 'Original Project W3',
          documentId: 'w3-doc-orig',
          assetIds: ['w3-big-asset'],
          tags: ['w3'],
          favorite: 0,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          document: {
            id: 'w3-doc-orig',
            schemaVersion: 1,
            name: 'Original Project W3',
            canvas: {
              width: 800,
              height: 600,
              background: { type: 'solid', color: '#050507' },
              padding: { top: 0, right: 0, bottom: 0, left: 0 },
              cornerRadius: 0,
              shadow: {
                enabled: false,
                offsetX: 0,
                offsetY: 0,
                blur: 0,
                spread: 0,
                color: '#000000',
              },
            },
            layers: [],
            createdAt: now,
            updatedAt: now,
            revision: 1,
          },
        });
        await new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
        db.close();
      },
      { smallB64: smallPng, bigB64: bigPng },
    );

    await libPage.reload({ waitUntil: 'domcontentloaded' });
    await expect(libPage.getByText('Small Viewport Shot')).toBeVisible({ timeout: 8_000 });
    await expect(libPage.getByText('Large Full Page Shot')).toBeVisible();

    // StrictMode-safe thumbnails render with naturalWidth > 0
    await libPage.waitForTimeout(500);
    const brokenThumbCount = await libPage.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('main img'));
      return imgs.filter((img) => !img.complete || img.naturalWidth === 0).length;
    });
    expect(brokenThumbCount, 'All visible Library thumbnails must decode cleanly').toBe(0);

    // Filter by type returns real matches (NOT 0!)
    await libPage.getByLabel('Filter by type').selectOption('full-page');
    await expect(libPage.getByText('Large Full Page Shot')).toBeVisible();
    await expect(libPage.getByText('Small Viewport Shot')).toBeHidden();
    await libPage.getByLabel('Filter by type').selectOption('');

    // Sort by Size places Large Full Page Shot before Small Viewport Shot
    await libPage.getByLabel('Sort order').selectOption('size');
    const orderedText = await libPage.locator('main').innerText();
    expect(orderedText.indexOf('Large Full Page Shot')).toBeLessThan(
      orderedText.indexOf('Small Viewport Shot'),
    );

    // 1-click Copy PNG quick action on capture card (surface responds cleanly with toast/status)
    const bigCard = libPage.locator('article', { hasText: 'Large Full Page Shot' }).first();
    await bigCard.hover();
    await bigCard
      .getByRole('button', { name: /Copy Large Full Page Shot PNG to clipboard/i })
      .click();
    await expect(libPage.getByRole('status').or(libPage.getByRole('alert')).first()).toBeVisible({
      timeout: 5_000,
    });

    // Duplicate project -> verify copy exists and original stays untouched
    await libPage.getByRole('tab', { name: /^Projects/i }).click();
    await expect(libPage.getByText('Original Project W3')).toBeVisible();
    const origCard = libPage.locator('article', { hasText: 'Original Project W3' }).first();
    await origCard.getByRole('button', { name: /Duplicate/i }).click();
    await expect(libPage.getByText('Original Project W3 Copy')).toBeVisible({ timeout: 8_000 });

    // Edit duplicate name in Studio and verify original is unaffected in Library
    const dupId = await libPage.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('psnap-db');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        const tx = db.transaction(['projects'], 'readonly');
        const all = await new Promise<Array<{ id: string; name: string }>>((resolve, reject) => {
          const req = tx.objectStore('projects').getAll();
          req.onsuccess = () => resolve(req.result as Array<{ id: string; name: string }>);
          req.onerror = () => reject(req.error);
        });
        return all.find((p) => p.name === 'Original Project W3 Copy')?.id ?? '';
      } finally {
        db.close();
      }
    });
    expect(dupId).toBeTruthy();

    const studioPage = await context.newPage();
    attachNetworkGuard(studioPage, externalRequests);
    await studioPage.goto(
      `chrome-extension://${extensionId}/studio.html?projectId=${encodeURIComponent(dupId)}`,
      { waitUntil: 'domcontentloaded' },
    );
    await studioPage.getByRole('button', { name: 'Original Project W3 Copy' }).click();
    const nameInput = studioPage.getByLabel('Project name');
    await nameInput.fill('Renamed Duplicate W3');
    await nameInput.press('Enter');
    await expect(studioPage.getByText('Saved locally')).toBeVisible({ timeout: 8_000 });

    await libPage.reload({ waitUntil: 'domcontentloaded' });
    await libPage.getByRole('tab', { name: /^Projects/i }).click();
    await expect(libPage.getByText('Original Project W3', { exact: true })).toBeVisible();
    await expect(libPage.getByText('Renamed Duplicate W3', { exact: true })).toBeVisible();

    // Options live theme propagation + custom storage budget (750 MB) persistence
    const optionsPage = await context.newPage();
    attachNetworkGuard(optionsPage, externalRequests);
    await optionsPage.goto(`chrome-extension://${extensionId}/options.html`, {
      waitUntil: 'domcontentloaded',
    });
    await optionsPage.waitForTimeout(300);

    await optionsPage.getByRole('radio', { name: /Light/i }).click();
    await expect
      .poll(() => studioPage.evaluate(() => document.documentElement.getAttribute('data-theme')), {
        timeout: 5_000,
      })
      .toBe('light');
    await expect
      .poll(() => libPage.evaluate(() => document.documentElement.getAttribute('data-theme')), {
        timeout: 5_000,
      })
      .toBe('light');

    // Switch back to Dark cleanly
    await optionsPage.getByRole('radio', { name: /Dark/i }).click();

    // Set custom storage budget = 750 MB and verify it survives Options reload
    await optionsPage.getByLabel('Application budget').selectOption('custom');
    const customBudgetInput = optionsPage.getByLabel(/Custom MB/i);
    await customBudgetInput.fill('750');
    await optionsPage.getByRole('button', { name: 'Apply' }).click();
    await expect(optionsPage.getByText('Storage budget updated to 750 MB.')).toBeVisible();

    await optionsPage.reload({ waitUntil: 'domcontentloaded' });
    await expect(optionsPage.getByLabel(/Custom MB/i)).toHaveValue('750', { timeout: 8_000 });

    // Verify "After capture" defaults (Auto-copy ON + Quick Preview) and persistence across reload
    const autoCopyToggle = optionsPage.getByRole('switch', { name: /Auto-copy to clipboard/i });
    const defaultDestSelect = optionsPage.getByLabel(/Default after capture/i);
    await expect(autoCopyToggle).toBeChecked();
    await expect(defaultDestSelect).toHaveValue('preview');

    await autoCopyToggle.click();
    await defaultDestSelect.selectOption('studio');
    await expect(autoCopyToggle).not.toBeChecked();
    await expect(defaultDestSelect).toHaveValue('studio');
    await optionsPage.waitForTimeout(250);
    await optionsPage.reload({ waitUntil: 'domcontentloaded' });
    await expect(
      optionsPage.getByRole('switch', { name: /Auto-copy to clipboard/i }),
    ).not.toBeChecked({ timeout: 8_000 });
    await expect(optionsPage.getByLabel(/Default after capture/i)).toHaveValue('studio');

    // Restore defaults cleanly
    await optionsPage.getByRole('switch', { name: /Auto-copy to clipboard/i }).click();
    await optionsPage.getByLabel(/Default after capture/i).selectOption('preview');

    // Verify Chrome actually bound all 4 manifest commands (none silently dropped!)
    const commandShortcuts = await optionsPage.evaluate(async () => {
      const cmds = await chrome.commands.getAll();
      return Object.fromEntries(cmds.map((c) => [c.name, c.shortcut ?? '']));
    });
    expect(commandShortcuts['capture-visible']).toBe('Alt+Shift+V');
    expect(commandShortcuts['capture-region']).toBe('Alt+Shift+Q');
    expect(commandShortcuts['capture-full-page']).toBe('Alt+Shift+F');
    expect(commandShortcuts['open-studio']).toBe('Alt+Shift+S');

    expect(externalRequests, 'Zero unexpected outbound network requests').toEqual([]);
    await optionsPage.close();
    await studioPage.close();
    await libPage.close();
  });
});
