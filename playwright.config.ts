import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, defineConfig } from '@playwright/test';

function resolveChromiumExecutable(): string | undefined {
  const defaultPath = chromium.executablePath();
  if (fs.existsSync(defaultPath)) return undefined;

  const cacheRoot =
    process.env.PLAYWRIGHT_BROWSERS_PATH ||
    (process.platform === 'win32'
      ? path.join(
          process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'),
          'ms-playwright',
        )
      : path.join(os.homedir(), '.cache', 'ms-playwright'));

  if (!fs.existsSync(cacheRoot)) return undefined;
  const revisions = fs
    .readdirSync(cacheRoot)
    .filter((d) => /^chromium-\d+$/.test(d))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));

  for (const rev of revisions) {
    const candidates = [
      path.join(cacheRoot, rev, 'chrome-win64', 'chrome.exe'),
      path.join(cacheRoot, rev, 'chrome-win', 'chrome.exe'),
      path.join(cacheRoot, rev, 'chrome-linux', 'chrome'),
    ];
    const hit = candidates.find((c) => fs.existsSync(c));
    if (hit) return hit;
  }
  return undefined;
}

const cachedChromium = resolveChromiumExecutable();

export default defineConfig({
  testDir: 'tests',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 30_000,
  expect: {
    timeout: 8_000,
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.01,
      animations: 'disabled',
    },
  },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'en-US',
    timezoneId: 'UTC',
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
    ...(cachedChromium ? { launchOptions: { executablePath: cachedChromium } } : {}),
  },
  projects: [
    {
      name: 'e2e',
      testDir: 'tests/e2e',
      testMatch: /.*\.spec\.ts/,
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: 'visual',
      testDir: 'tests/visual',
      testMatch: /.*\.spec\.ts/,
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
      },
    },
  ],
});
