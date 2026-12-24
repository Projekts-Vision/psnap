import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';

const EXT_DIR = path.resolve(process.env.PSNAP_EXT_DIR ?? '.output/chrome-mv3');

async function launchExtensionContext(): Promise<{
  context: BrowserContext;
  extensionId: string;
  userDataDir: string;
}> {
  if (!fs.existsSync(path.join(EXT_DIR, 'manifest.json'))) {
    throw new Error(`Extension build missing at ${EXT_DIR}. Run pnpm build first.`);
  }
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'psnap-a11y-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: [
      `--disable-extensions-except=${EXT_DIR}`,
      `--load-extension=${EXT_DIR}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });

  let [worker] = context.serviceWorkers();
  if (!worker) {
    worker = await context.waitForEvent('serviceworker', { timeout: 15_000 });
  }
  const extensionId = worker.url().split('/')[2] ?? '';
  return { context, extensionId, userDataDir };
}

async function runAxe(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
    .analyze();
  const blocking = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  if (blocking.length > 0) {
    const summary = blocking
      .map((v) => `[${v.impact}] ${v.id}: ${v.help} (${v.nodes.length} nodes)`)
      .join('\n');
    expect(blocking, `${label} WCAG 2.2 AA violations:\n${summary}`).toEqual([]);
  }
}

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  await page.evaluate((next) => {
    document.documentElement.setAttribute('data-theme', next);
    try {
      window.localStorage.setItem('psnap.theme', next);
    } catch {
      // ignore
    }
  }, theme);
  await page.waitForTimeout(350);
}

test.describe('WCAG 2.2 AA accessibility & keyboard navigation', () => {
  let context: BrowserContext;
  let extensionId: string;
  let userDataDir: string;

  test.beforeAll(async () => {
    const launched = await launchExtensionContext();
    context = launched.context;
    extensionId = launched.extensionId;
    userDataDir = launched.userDataDir;
  });

  test.afterAll(async () => {
    await context?.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
    } catch {
      // Ignore transient Windows SQLite lock on temp profile cleanup.
    }
  });

  for (const theme of ['dark', 'light'] as const) {
    test(`Popup, Studio, Library, Options & Command Center pass Axe AA (${theme})`, async () => {
      const page = await context.newPage();
      const base = `chrome-extension://${extensionId}`;
      const externalRequests: string[] = [];
      page.on('request', (req) => {
        const url = req.url();
        if (/^https?:\/\//i.test(url) && !url.startsWith('http://127.0.0.1')) {
          externalRequests.push(url);
        }
      });

      const surfaces = [
        { name: 'Popup', path: '/popup.html', viewport: { width: 400, height: 640 } },
        { name: 'Studio', path: '/studio.html', viewport: { width: 1280, height: 800 } },
        { name: 'Library', path: '/library.html', viewport: { width: 1280, height: 800 } },
        { name: 'Options', path: '/options.html', viewport: { width: 1280, height: 800 } },
      ];

      for (const surface of surfaces) {
        await page.setViewportSize(surface.viewport);
        await page.goto(`${base}${surface.path}`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(250);
        await setTheme(page, theme);
        await runAxe(page, `${surface.name} (${theme})`);

        // Verify keyboard Tab moves focus cleanly onto an interactive element
        await page.keyboard.press('Tab');
        const focusedTag = await page.evaluate(() => document.activeElement?.tagName ?? '');
        expect(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY']).toContain(focusedTag);

        // Popup: also audit expanded "More options" disclosure
        if (surface.name === 'Popup') {
          const moreBtn = page.getByRole('button', { name: /More options/i });
          if ((await moreBtn.count()) > 0 && (await moreBtn.isVisible())) {
            await moreBtn.click();
            await page.waitForTimeout(200);
            await runAxe(page, `Popup Expanded (${theme})`);
          }
        }

        // Studio: also audit with compact Privacy Shield drawer open
        if (surface.name === 'Studio') {
          const drawerBtn = page.getByRole('button', { name: 'Privacy Shield' });
          if ((await drawerBtn.count()) > 0 && (await drawerBtn.isVisible())) {
            await drawerBtn.click();
            await page.waitForTimeout(200);
            await runAxe(page, `Studio + Compact Drawer (${theme})`);
          }
        }
      }

      // Open Command Center in Studio via Ctrl+K, verify Axe + arrow/Escape keyboard handling
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${base}/studio.html`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(200);
      await setTheme(page, theme);
      await page.keyboard.press('Control+k');
      await page.waitForTimeout(150);
      const dialog = page.getByRole('dialog');
      if (await dialog.isVisible()) {
        await runAxe(page, `Command Center (${theme})`);
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
      }

      expect(externalRequests, 'Zero unexpected outbound network requests').toEqual([]);
      await page.close();
    });
  }
});

test('QuickPreviewOverlay mounted live on a webpage passes Axe AA', async () => {
  const server = http.createServer((_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(
      '<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Preview Host</title><style>body{margin:0;padding:40px;background:#09090d;color:#f4f4f8;font-family:Arial,sans-serif}</style></head><body><main><h1>Dashboard Overview</h1><p>Local test fixture for Quick Preview accessibility audit.</p></main></body></html>',
    );
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as AddressInfo).port;
  const tmpExt = fs.mkdtempSync(path.join(os.tmpdir(), 'psnap-a11y-qp-'));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'psnap-a11y-qp-prof-'));
  let context: BrowserContext | null = null;
  try {
    fs.cpSync(EXT_DIR, tmpExt, { recursive: true });
    const manifestPath = path.join(tmpExt, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
    manifest.host_permissions = ['<all_urls>'];
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

    context = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      args: [
        `--disable-extensions-except=${tmpExt}`,
        `--load-extension=${tmpExt}`,
        '--no-first-run',
        '--no-default-browser-check',
      ],
    });
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15_000 });
    const extensionId = worker.url().split('/')[2] ?? '';

    const hostTab = await context.newPage();
    await hostTab.setViewportSize({ width: 1280, height: 800 });
    await hostTab.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });

    const extPage = await context.newPage();
    await extPage.goto(`chrome-extension://${extensionId}/library.html`, {
      waitUntil: 'domcontentloaded',
    });
    await extPage.evaluate(async (url) => {
      const tabs = await chrome.tabs.query({});
      const target = tabs.find((t) => t.url === url);
      if (!target || typeof target.id !== 'number') throw new Error('Host tab not found');
      await chrome.tabs.update(target.id, { active: true });
      const res = (await chrome.runtime.sendMessage({
        protocolVersion: 1,
        type: 'capture:start',
        requestId: `a11y-qp-${Date.now()}`,
        timestamp: Date.now(),
        payload: {
          request: {
            id: `cap-a11y-qp-${Date.now()}`,
            tabId: target.id,
            mode: 'viewport',
            destination: 'preview',
            autoCopy: true,
          },
        },
      })) as { ok: boolean; error?: { message?: string } };
      if (!res?.ok) throw new Error(res?.error?.message ?? 'capture:start failed');
    }, `http://127.0.0.1:${port}/`);

    await hostTab.bringToFront();
    await expect(hostTab.getByRole('dialog', { name: 'P-Snap Quick Preview' })).toBeVisible({
      timeout: 10_000,
    });
    await runAxe(hostTab, 'QuickPreviewOverlay live (dark)');
    await extPage.close();
    await hostTab.close();
  } finally {
    await context?.close();
    await new Promise<void>((r) => server.close(() => r()));
    for (const dir of [userDataDir, tmpExt]) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
      } catch {
        // Ignore transient Windows SQLite lock on temp profile cleanup.
      }
    }
  }
});
