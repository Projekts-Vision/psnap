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
  testDir: '.',
  testMatch: /.*\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  reporter: [['list']],
  use: {
    locale: 'en-US',
    timezoneId: 'UTC',
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
    ...(cachedChromium ? { launchOptions: { executablePath: cachedChromium } } : {}),
  },
});
