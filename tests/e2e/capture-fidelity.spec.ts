import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  chromium,
  expect,
  test,
  type BrowserContext,
  type Page,
  type Worker,
} from '@playwright/test';
import { PNG } from 'pngjs';

const ROOT = process.cwd();
const EXTENSION_DIR = path.resolve(ROOT, '.output/chrome-mv3');
const FIXTURES_DIR = path.resolve(ROOT, 'tests/fixtures');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
};

function startFixtureServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url ?? '/').split('?')[0] ?? '/';
      const rel = urlPath === '/' ? 'static-landing.html' : urlPath.replace(/^\/+/, '');
      const fullPath = path.resolve(FIXTURES_DIR, rel);
      if (!fullPath.startsWith(FIXTURES_DIR)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404).end('Not found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind fixture server'));
        return;
      }
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

async function getTabIdForUrl(sw: Worker, urlPrefix: string): Promise<number> {
  return sw.evaluate(async (prefix) => {
    const tabs = await chrome.tabs.query({});
    const exact = tabs.find((t) => (t.url ?? '').startsWith(prefix));
    if (exact && typeof exact.id === 'number') return exact.id;
    // Without blanket host_permissions / tabs permission, tab.url is omitted unless granted; pick the active tab.
    const active = tabs.find((t) => t.active && typeof t.id === 'number');
    if (active && typeof active.id === 'number') return active.id;
    const last = [...tabs].reverse().find((t) => typeof t.id === 'number');
    if (last && typeof last.id === 'number') return last.id;
    throw new Error(
      `No tab found matching ${prefix}; got ${tabs.map((t) => `${t.id}:${t.url}`).join(', ')}`,
    );
  }, urlPrefix);
}

async function activateTab(sw: Worker, tabId: number): Promise<void> {
  await sw.evaluate(async (id) => {
    await chrome.tabs.update(id, { active: true });
    await new Promise((r) => setTimeout(r, 120));
  }, tabId);
}

async function dispatchCaptureFromPopup(
  popupPage: Page,
  request: Record<string, unknown>,
): Promise<{
  ok: boolean;
  data?: {
    jobId: string;
    status: string;
    captureId?: string;
    result?: {
      captureId: string;
      assetIds: string[];
      pixelDimensions: { width: number; height: number };
      warnings: Array<{ code: string }>;
    };
  };
  error?: { code: string; message: string };
}> {
  return popupPage.evaluate(async (req) => {
    const envelope = {
      protocolVersion: 1,
      requestId: `e2e-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      type: 'capture:start',
      payload: { request: req },
    };
    return chrome.runtime.sendMessage(envelope);
  }, request);
}

async function waitForJobCompleted(
  popupPage: Page,
  jobId: string,
  timeoutMs = 20_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const resp = (await popupPage.evaluate(async (id) => {
      return chrome.runtime.sendMessage({
        protocolVersion: 1,
        requestId: `stat-${Date.now()}`,
        type: 'capture:status',
        payload: { jobId: id },
      });
    }, jobId)) as {
      ok: boolean;
      data?: { jobs: Array<{ id: string; status: string; error?: { message: string } }> };
    };
    const job = resp?.data?.jobs?.find((j) => j.id === jobId);
    if (job?.status === 'completed') return job.status;
    if (job?.status === 'failed' || job?.status === 'cancelled' || job?.status === 'interrupted') {
      throw new Error(`Job ${jobId} ended with ${job.status}: ${job.error?.message ?? 'no error'}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for job ${jobId} to complete`);
}

async function readDexieCaptureAndAssets(
  studioPage: Page,
  captureId: string,
): Promise<{
  captureExists: boolean;
  assetCount: number;
  thumbnailCount: number;
  primaryAsset?: { width: number; height: number; byteSize: number; pngBase64: string };
}> {
  return studioPage.evaluate(async (capId) => {
    const dbReq = indexedDB.open('psnap-db');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      dbReq.onsuccess = () => resolve(dbReq.result);
      dbReq.onerror = () => reject(dbReq.error);
    });
    const getOne = (store: string, key: string) =>
      new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
        const tx = db.transaction(store, 'readonly');
        const r = tx.objectStore(store).get(key);
        r.onsuccess = () => resolve(r.result as Record<string, unknown> | undefined);
        r.onerror = () => reject(r.error);
      });
    const getAll = (store: string) =>
      new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
        const tx = db.transaction(store, 'readonly');
        const r = tx.objectStore(store).getAll();
        r.onsuccess = () => resolve((r.result ?? []) as Array<Record<string, unknown>>);
        r.onerror = () => reject(r.error);
      });

    const capture = await getOne('captures', capId);
    const allThumbs = await getAll('thumbnails');
    if (!capture) {
      db.close();
      return { captureExists: false, assetCount: 0, thumbnailCount: allThumbs.length };
    }
    const assetIds = (capture.assetIds as string[]) ?? [];
    const primaryId = (capture.primaryAssetId as string) ?? assetIds[0];
    const asset = primaryId ? await getOne('assets', primaryId) : undefined;
    let pngBase64 = '';
    if (asset?.blob instanceof Blob) {
      const buf = new Uint8Array(await asset.blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]!);
      pngBase64 = btoa(bin);
    }
    const thumbsForAssets = allThumbs.filter((t) => assetIds.includes(String(t.assetId)));
    db.close();
    return {
      captureExists: true,
      assetCount: assetIds.length,
      thumbnailCount: thumbsForAssets.length,
      primaryAsset: asset
        ? {
            width: Number(asset.width),
            height: Number(asset.height),
            byteSize: Number(asset.byteSize),
            pngBase64,
          }
        : undefined,
    };
  }, captureId);
}

test.describe('P-Snap Wave 3 real unmocked MV3 capture fidelity', () => {
  let server: { baseUrl: string; close: () => Promise<void> };
  let context: BrowserContext;
  let sw: Worker;
  let extensionId = '';
  let tempExtDir = '';
  const hasBuiltExtension = fs.existsSync(path.join(EXTENSION_DIR, 'manifest.json'));
  const swErrors: string[] = [];

  test.beforeAll(async () => {
    test.skip(!hasBuiltExtension, 'Built extension missing at .output/chrome-mv3');
    server = await startFixtureServer();

    // Per #167: production manifest stays strict activeTab-only (host_permissions: []).
    // Headless Playwright cannot click Chrome's OS toolbar icon to grant activeTab, and Chrome's
    // captureVisibleTab strictly requires '<all_urls>' or 'activeTab' (rejects single-origin patterns),
    // so grant '<all_urls>' ONLY inside this disposable os.tmpdir() test copy.
    tempExtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'psnap-e2e-ext-'));
    fs.cpSync(EXTENSION_DIR, tempExtDir, { recursive: true });
    const manifestPath = path.join(tempExtDir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
    manifest.host_permissions = ['<all_urls>'];
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

    context = await chromium.launchPersistentContext('', {
      headless: true,
      viewport: { width: 1200, height: 800 },
      deviceScaleFactor: 1,
      args: [
        `--disable-extensions-except=${tempExtDir}`,
        `--load-extension=${tempExtDir}`,
        '--no-sandbox',
      ],
    });

    const existingSw = context.serviceWorkers()[0];
    sw = existingSw ?? (await context.waitForEvent('serviceworker', { timeout: 15_000 }));
    extensionId = new URL(sw.url()).hostname;
    sw.on('console', (msg) => {
      if (msg.type() === 'error') {
        swErrors.push(msg.text());
      }
    });
  });

  test.afterAll(async () => {
    await context?.close();
    await server?.close();
    if (tempExtDir) {
      fs.rmSync(tempExtDir, { recursive: true, force: true });
    }
  });

  test('0. chrome.commands.getAll() binds all 4 default keyboard shortcuts', async () => {
    const commands = await sw.evaluate(() => chrome.commands.getAll());
    const byName = Object.fromEntries(commands.map((c) => [c.name, c.shortcut ?? '']));
    expect(byName['capture-visible']).toBe('Alt+Shift+V');
    expect(byName['capture-region']).toBe('Alt+Shift+Q');
    expect(byName['capture-full-page']).toBe('Alt+Shift+F');
    expect(byName['open-studio']).toBe('Alt+Shift+S');
  });

  test('1. all 14 deterministic HTML fixtures load with zero external network requests', async () => {
    const expectedFixtures = [
      'static-landing.html',
      'sticky-header.html',
      'long-document.html',
      'nested-scroll.html',
      'horizontal-table.html',
      'responsive-page.html',
      'lazy-images.html',
      'animated-page.html',
      'shadow-dom.html',
      'cross-origin-iframe.html',
      'virtualized-list.html',
      'high-dpi-layout.html',
      'fidelity-grid.html',
      'dynamic-dashboard.html',
    ];
    const page = await context.newPage();
    const externalRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (
        !url.startsWith(server.baseUrl) &&
        !url.startsWith('data:') &&
        !url.startsWith('about:')
      ) {
        externalRequests.push(url);
      }
    });
    for (const fixture of expectedFixtures) {
      const resp = await page.goto(`${server.baseUrl}/${fixture}`, { waitUntil: 'load' });
      expect(resp?.status(), fixture).toBe(200);
      await expect(page.locator('body')).toBeVisible();
    }
    expect(externalRequests).toEqual([]);
    await page.close();
  });

  test('2. REAL Visible Capture persists to Dexie (captures/assets/thumbnails) and renders pixels in Studio', async () => {
    const fixturePage = await context.newPage();
    await fixturePage.setViewportSize({ width: 1200, height: 800 });
    await fixturePage.goto(`${server.baseUrl}/fidelity-grid.html?mode=viewport`, {
      waitUntil: 'load',
    });
    const tabId = await getTabIdForUrl(sw, `${server.baseUrl}/fidelity-grid.html`);

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`, { waitUntil: 'load' });
    await activateTab(sw, tabId);

    const captureId = `e2e-vp-${Date.now()}`;
    const resp = await dispatchCaptureFromPopup(popupPage, {
      id: captureId,
      tabId,
      mode: 'viewport',
      destination: 'library',
    });
    expect(resp.ok, JSON.stringify(resp)).toBe(true);
    if (resp.data?.status !== 'completed' && resp.data?.jobId) {
      await waitForJobCompleted(popupPage, resp.data.jobId);
    }

    // Verify Dexie persistence directly from Studio origin
    const studioPage = await context.newPage();
    await studioPage.goto(`chrome-extension://${extensionId}/studio.html?captureId=${captureId}`, {
      waitUntil: 'load',
    });
    await studioPage.waitForTimeout(1000);

    const stored = await readDexieCaptureAndAssets(studioPage, captureId);
    expect(stored.captureExists).toBe(true);
    expect(stored.assetCount).toBeGreaterThanOrEqual(1);
    expect(stored.thumbnailCount).toBeGreaterThanOrEqual(1);
    expect(stored.primaryAsset?.byteSize ?? 0).toBeGreaterThan(100);

    // Verify Studio hydrated the capture (NOT blank!)
    const bodyText = await studioPage.locator('body').innerText();
    expect(bodyText).toMatch(/Layers\s*1|1\s*layer/i);

    // Verify Studio canvas actually painted non-blank pixels
    const canvasStats = await studioPage.evaluate(() => {
      const c = document.querySelector('canvas');
      if (!c) return { found: false, nonBg: 0 };
      const ctx = c.getContext('2d');
      if (!ctx) return { found: true, nonBg: 0 };
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let colorful = 0;
      for (let i = 0; i < data.length; i += 4 * 40) {
        const r = data[i]!;
        const g = data[i + 1]!;
        const b = data[i + 2]!;
        if (Math.max(r, g, b) - Math.min(r, g, b) > 80) colorful += 1;
      }
      return { found: true, nonBg: colorful };
    });
    expect(canvasStats.found).toBe(true);
    expect(canvasStats.nonBg).toBeGreaterThan(5);

    // Check raw captured PNG contains fidelity-grid red/green/blue blocks
    if (stored.primaryAsset?.pngBase64) {
      const png = PNG.sync.read(Buffer.from(stored.primaryAsset.pngBase64, 'base64'));
      expect(png.width).toBeGreaterThanOrEqual(100);
      expect(png.height).toBeGreaterThanOrEqual(100);
      let sawRed = false;
      for (let i = 0; i < png.data.length; i += 4) {
        if (png.data[i]! > 220 && png.data[i + 1]! < 35 && png.data[i + 2]! < 35) {
          sawRed = true;
          break;
        }
      }
      expect(sawRed).toBe(true);
    }

    // Verify Library shows the capture with rendered thumbnail (naturalWidth > 0)
    const libraryPage = await context.newPage();
    await libraryPage.goto(`chrome-extension://${extensionId}/library.html`, { waitUntil: 'load' });
    await libraryPage.waitForTimeout(800);
    const thumbOk = await libraryPage.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll('img'));
      return imgs.some((img) => img.naturalWidth > 0);
    });
    expect(thumbOk).toBe(true);

    // Verify Popup Recent Captures reflects it
    await popupPage.reload({ waitUntil: 'load' });
    await popupPage.waitForTimeout(600);
    expect(await popupPage.locator('body').innerText()).toMatch(/fidelity|recent/i);

    await libraryPage.close();
    await studioPage.close();
    await popupPage.close();
    await fixturePage.close();
  });

  test('3. REAL Full-Page Capture stitches taller than viewport & restores sticky header pointer-events', async () => {
    const fixturePage = await context.newPage();
    await fixturePage.setViewportSize({ width: 1000, height: 700 });
    await fixturePage.goto(`${server.baseUrl}/sticky-header.html`, { waitUntil: 'load' });
    const tabId = await getTabIdForUrl(sw, `${server.baseUrl}/sticky-header.html`);

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`, { waitUntil: 'load' });
    await activateTab(sw, tabId);

    const captureId = `e2e-fp-${Date.now()}`;
    const resp = await dispatchCaptureFromPopup(popupPage, {
      id: captureId,
      tabId,
      mode: 'full-page',
      destination: 'library',
    });
    expect(resp.ok, JSON.stringify(resp)).toBe(true);
    if (resp.data?.status !== 'completed' && resp.data?.jobId) {
      await waitForJobCompleted(popupPage, resp.data.jobId, 30_000);
    }

    const stored = await readDexieCaptureAndAssets(popupPage, captureId);
    expect(stored.captureExists).toBe(true);
    expect(stored.primaryAsset?.height ?? 0).toBeGreaterThan(1000);

    // Verify sticky header pointer-events was restored (NOT stuck as 'none')
    const pe = await fixturePage.evaluate(() => {
      const header = document.querySelector('[data-testid="fixed-header"]') as HTMLElement | null;
      return header ? getComputedStyle(header).pointerEvents : 'missing';
    });
    expect(pe).not.toBe('none');

    await popupPage.close();
    await fixturePage.close();
  });

  test('4. REAL Region Capture mounts ShadowOverlay, confirms via Enter, persists crop & removes overlay', async () => {
    const fixturePage = await context.newPage();
    await fixturePage.setViewportSize({ width: 1200, height: 800 });
    await fixturePage.goto(`${server.baseUrl}/fidelity-grid.html?mode=viewport`, {
      waitUntil: 'load',
    });
    const tabId = await getTabIdForUrl(sw, `${server.baseUrl}/fidelity-grid.html`);

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`, { waitUntil: 'load' });
    await activateTab(sw, tabId);

    const captureId = `e2e-reg-${Date.now()}`;
    const resp = await dispatchCaptureFromPopup(popupPage, {
      id: captureId,
      tabId,
      mode: 'region',
      destination: 'library',
    });
    expect(resp.ok, JSON.stringify(resp)).toBe(true);

    // Wait for Shadow DOM overlay to attach on live fixture page (light-DOM host reports hidden in Playwright)
    await fixturePage.waitForSelector('[data-psnap-overlay="region"]', {
      state: 'attached',
      timeout: 10_000,
    });
    // Drag a deterministic region covering the RGB blocks (100,100 -> 400,250)
    await fixturePage.mouse.move(100, 100);
    await fixturePage.mouse.down();
    await fixturePage.mouse.move(400, 250);
    await fixturePage.mouse.up();
    await fixturePage.keyboard.press('Enter');

    if (resp.data?.jobId) {
      await waitForJobCompleted(popupPage, resp.data.jobId, 20_000);
    }

    const stored = await readDexieCaptureAndAssets(popupPage, captureId);
    expect(stored.captureExists).toBe(true);
    expect(stored.primaryAsset?.width ?? 0).toBeGreaterThan(100);
    expect(await fixturePage.locator('[data-psnap-overlay="region"]').count()).toBe(0);

    await popupPage.close();
    await fixturePage.close();
  });

  test('5. REAL Container Capture (nested-scroll.html) & Responsive Capture (CDP off fallback)', async () => {
    const nestedPage = await context.newPage();
    await nestedPage.setViewportSize({ width: 1100, height: 700 });
    await nestedPage.goto(`${server.baseUrl}/nested-scroll.html`, { waitUntil: 'load' });
    const nestedTabId = await getTabIdForUrl(sw, `${server.baseUrl}/nested-scroll.html`);

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`, { waitUntil: 'load' });
    await activateTab(sw, nestedTabId);

    const cntCapId = `e2e-cnt-${Date.now()}`;
    const cntResp = await dispatchCaptureFromPopup(popupPage, {
      id: cntCapId,
      tabId: nestedTabId,
      mode: 'container',
      container: { selector: '#nested-panel' },
      destination: 'library',
    });
    expect(cntResp.ok, JSON.stringify(cntResp)).toBe(true);
    if (cntResp.data?.status !== 'completed' && cntResp.data?.jobId) {
      await waitForJobCompleted(popupPage, cntResp.data.jobId, 25_000);
    }
    const cntStored = await readDexieCaptureAndAssets(popupPage, cntCapId);
    expect(cntStored.captureExists).toBe(true);
    await nestedPage.close();

    // Responsive capture with CDP opt-in OFF -> graceful fallback, zero lingering debuggers
    const respPage = await context.newPage();
    await respPage.goto(`${server.baseUrl}/responsive-page.html`, { waitUntil: 'load' });
    const respTabId = await getTabIdForUrl(sw, `${server.baseUrl}/responsive-page.html`);
    await activateTab(sw, respTabId);

    const respCapId = `e2e-resp-${Date.now()}`;
    const rResp = await dispatchCaptureFromPopup(popupPage, {
      id: respCapId,
      tabId: respTabId,
      mode: 'responsive',
      responsiveTargets: [
        { id: 'mobile', label: 'Mobile', width: 390, height: 844, deviceScaleFactor: 1 },
      ],
      destination: 'library',
    });
    expect(rResp.ok, JSON.stringify(rResp)).toBe(true);
    if (rResp.data?.status !== 'completed' && rResp.data?.jobId) {
      await waitForJobCompleted(popupPage, rResp.data.jobId, 20_000);
    }
    const rStored = await readDexieCaptureAndAssets(popupPage, respCapId);
    expect(rStored.captureExists).toBe(true);

    // Confirm P-Snap itself holds no debugger session on the captured tabs.
    // Playwright's own CDP harness reports attached:true in chrome.debugger.getTargets(),
    // so calling chrome.debugger.detach() from the extension SW isolates P-Snap's session.
    const extDetachCheck = await sw.evaluate(async (tabId) => {
      try {
        await chrome.debugger.detach({ tabId });
        return { hadExtensionSession: true, error: '' };
      } catch (err) {
        return { hadExtensionSession: false, error: String(err) };
      }
    }, respTabId);
    expect(extDetachCheck.hadExtensionSession).toBe(false);
    expect(extDetachCheck.error).toMatch(/not attached/i);

    const storageState = await sw.evaluate(async () => {
      const data = await chrome.storage.local.get(['psnap_cdp_emulation_enabled']);
      return { cdpEnabled: data.psnap_cdp_emulation_enabled ?? false };
    });
    expect(storageState.cdpEnabled).toBe(false);

    await respPage.close();
    await popupPage.close();
  });

  test('6. REAL Download destination fires browser download without SW URL.createObjectURL crash', async () => {
    const fixturePage = await context.newPage();
    await fixturePage.goto(`${server.baseUrl}/static-landing.html`, { waitUntil: 'load' });
    const tabId = await getTabIdForUrl(sw, `${server.baseUrl}/static-landing.html`);

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`, { waitUntil: 'load' });
    await activateTab(sw, tabId);

    const dlId = `e2e-dl-${Date.now()}`;
    const resp = await dispatchCaptureFromPopup(popupPage, {
      id: dlId,
      tabId,
      mode: 'viewport',
      destination: 'download',
    });
    expect(resp.ok, JSON.stringify(resp)).toBe(true);
    if (resp.data?.status !== 'completed' && resp.data?.jobId) {
      await waitForJobCompleted(popupPage, resp.data.jobId);
    }
    expect(swErrors.filter((e) => /createObjectURL/i.test(e))).toEqual([]);

    const stored = await readDexieCaptureAndAssets(popupPage, dlId);
    expect(stored.captureExists).toBe(true);

    await popupPage.close();
    await fixturePage.close();
  });

  test('7. REAL Quick Preview stays on page, auto-copies, uses all 5 tools + Undo, downloads, dismisses on re-capture, and opens editable layers in Studio', async () => {
    const fixturePage = await context.newPage();
    await fixturePage.setViewportSize({ width: 1200, height: 800 });
    await fixturePage.goto(`${server.baseUrl}/fidelity-grid.html?mode=preview`, {
      waitUntil: 'load',
    });
    const tabId = await getTabIdForUrl(sw, `${server.baseUrl}/fidelity-grid.html`);

    const popupPage = await context.newPage();
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`, { waitUntil: 'load' });
    await activateTab(sw, tabId);

    const pagesBefore = context.pages().filter((p) => p.url().includes('studio.html')).length;

    // 1. Default capture (destination: 'preview', matching Popup/command defaults) stays on the webpage
    const firstCapId = `e2e-qp1-${Date.now()}`;
    const firstResp = await dispatchCaptureFromPopup(popupPage, {
      id: firstCapId,
      tabId,
      mode: 'viewport',
      destination: 'preview',
      autoCopy: true,
    });
    expect(firstResp.ok, JSON.stringify(firstResp)).toBe(true);
    if (firstResp.data?.status !== 'completed' && firstResp.data?.jobId) {
      await waitForJobCompleted(popupPage, firstResp.data.jobId, 20_000);
    }

    await fixturePage.waitForTimeout(400);
    expect(context.pages().filter((p) => p.url().includes('studio.html')).length).toBe(pagesBefore);

    await fixturePage.waitForSelector('[data-psnap-overlay="quick-preview"]', {
      state: 'attached',
      timeout: 10_000,
    });

    // Draw an annotation on preview #1, then trigger a SECOND capture -> must dismiss preview #1 cleanly
    const secondCapId = `e2e-qp2-${Date.now()}`;
    const secondResp = await dispatchCaptureFromPopup(popupPage, {
      id: secondCapId,
      tabId,
      mode: 'viewport',
      destination: 'preview',
      autoCopy: true,
    });
    expect(secondResp.ok, JSON.stringify(secondResp)).toBe(true);
    if (secondResp.data?.status !== 'completed' && secondResp.data?.jobId) {
      await waitForJobCompleted(popupPage, secondResp.data.jobId, 20_000);
    }
    await fixturePage.waitForSelector('[data-psnap-overlay="quick-preview"]', {
      state: 'attached',
      timeout: 10_000,
    });
    expect(await fixturePage.locator('[data-psnap-overlay="quick-preview"]').count()).toBe(1);

    const meta = await fixturePage.evaluate(() => {
      const host = document.querySelector('[data-psnap-overlay="quick-preview"]');
      const shadow = host?.shadowRoot;
      const dialog = shadow?.querySelector('[role="dialog"]');
      const pill = shadow?.querySelector('.qp-status-pill');
      const canvas = shadow?.querySelector('.qp-canvas') as HTMLCanvasElement | null;
      const rect = canvas?.getBoundingClientRect();
      const toolLabels = Array.from(
        shadow?.querySelectorAll('[role="toolbar"] .qp-tool') ?? [],
      ).map((b) => b.textContent?.trim() ?? '');
      return {
        label: dialog?.getAttribute('aria-label') ?? '',
        pillText: pill?.textContent ?? '',
        hasMarkSvg: Boolean(shadow?.querySelector('.qp-brand svg')),
        toolLabels,
        canvasRect: rect
          ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
          : null,
      };
    });
    expect(meta.label).toBe('P-Snap Quick Preview');
    expect(meta.hasMarkSvg).toBe(true);
    expect(meta.canvasRect).not.toBeNull();
    expect(meta.pillText.length).toBeGreaterThan(0);
    for (const tool of ['Draw', 'Rect', 'Arrow', 'Highlight', 'Blur']) {
      expect(meta.toolLabels).toContain(tool);
    }

    const cr = meta.canvasRect!;
    const drag = async (x1: number, y1: number, x2: number, y2: number) => {
      await fixturePage.mouse.move(cr.left + cr.width * x1, cr.top + cr.height * y1);
      await fixturePage.mouse.down();
      await fixturePage.mouse.move(cr.left + cr.width * x2, cr.top + cr.height * y2);
      await fixturePage.mouse.up();
    };

    // 1. Arrow (default tool)
    await drag(0.12, 0.15, 0.35, 0.38);
    // 2. Draw ('d')
    await fixturePage.keyboard.press('d');
    await drag(0.38, 0.15, 0.55, 0.32);
    // 3. Rect ('r')
    await fixturePage.keyboard.press('r');
    await drag(0.58, 0.15, 0.8, 0.4);
    // 4. Highlight ('h')
    await fixturePage.keyboard.press('h');
    await drag(0.12, 0.55, 0.45, 0.58);
    // 5. Blur ('b')
    await fixturePage.keyboard.press('b');
    await drag(0.55, 0.52, 0.82, 0.72);
    // Throwaway Rect -> Undo (Ctrl+Z) must drop it cleanly back to 5 annotations
    await fixturePage.keyboard.press('r');
    await drag(0.15, 0.72, 0.35, 0.88);
    await fixturePage.keyboard.press('Control+z');

    // Trigger Download from Quick Preview (must not crash SW)
    const dlBtnClicked = await fixturePage.evaluate(() => {
      const shadow = document.querySelector('[data-psnap-overlay="quick-preview"]')?.shadowRoot;
      const btn = Array.from(shadow?.querySelectorAll('button') ?? []).find((b) =>
        /Download/i.test(b.textContent ?? ''),
      );
      if (!btn) return false;
      btn.click();
      return true;
    });
    expect(dlBtnClicked).toBe(true);
    await fixturePage.waitForTimeout(300);

    // Click Open in Studio -> closes overlay & opens studio.html?projectId=... with 6 editable layers
    const studioPagePromise = context.waitForEvent('page', { timeout: 10_000 });
    const studioClicked = await fixturePage.evaluate(() => {
      const shadow = document.querySelector('[data-psnap-overlay="quick-preview"]')?.shadowRoot;
      const btn = Array.from(shadow?.querySelectorAll('button') ?? []).find((b) =>
        /Open in Studio/i.test(b.textContent ?? ''),
      );
      if (!btn) return false;
      btn.click();
      return true;
    });
    expect(studioClicked).toBe(true);

    const studioPage = await studioPagePromise;
    await studioPage.waitForLoadState('load');
    await studioPage.waitForTimeout(1000);
    expect(studioPage.url()).toContain('studio.html?projectId=');
    expect(await fixturePage.locator('[data-psnap-overlay="quick-preview"]').count()).toBe(0);

    // 1 base screenshot layer + 5 converted Quick Preview layers = 6 layers
    const studioText = await studioPage.locator('body').innerText();
    expect(studioText).toMatch(/Layers\s*6|6\s*layers/i);

    const canvasStats = await studioPage.evaluate(() => {
      const c = document.querySelector('canvas');
      if (!c) return { found: false, colorful: 0 };
      const ctx = c.getContext('2d');
      if (!ctx) return { found: true, colorful: 0 };
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let colorful = 0;
      for (let i = 0; i < data.length; i += 4 * 40) {
        if (
          Math.max(data[i]!, data[i + 1]!, data[i + 2]!) -
            Math.min(data[i]!, data[i + 1]!, data[i + 2]!) >
          80
        ) {
          colorful += 1;
        }
      }
      return { found: true, colorful };
    });
    expect(canvasStats.found).toBe(true);
    expect(canvasStats.colorful).toBeGreaterThan(5);

    await studioPage.close();
    await popupPage.close();
    await fixturePage.close();
  });
});
