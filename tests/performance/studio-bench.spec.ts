import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { chromium, expect, test, type BrowserContext } from '@playwright/test';
import { PNG } from 'pngjs';
import {
  collectHostEnvironment,
  formatBenchmarkTable,
  summarizeSamples,
  type BenchmarkSummary,
} from './bench-stats';

const ROOT_DIR = path.resolve(import.meta.dirname, '../..');
const EXT_DIR = path.join(ROOT_DIR, '.output', 'chrome-mv3');
const HERO_FIXTURE_PATH = path.join(ROOT_DIR, 'tests', 'fixtures', 'assets', 'hero-sample.png');

interface EsbuildApi {
  build(options: Record<string, unknown>): Promise<{
    outputFiles: Array<{ text: string }>;
  }>;
}

function loadEsbuild(): EsbuildApi {
  const req = createRequire(import.meta.url);
  // Resolve esbuild directly from project or transitive wxt dependency inside node_modules
  try {
    return req('esbuild') as EsbuildApi;
  } catch {
    const wxtEntry = req.resolve('wxt');
    const wxtReq = createRequire(wxtEntry);
    return wxtReq('esbuild') as EsbuildApi;
  }
}

async function bundleRendererHarness(): Promise<string> {
  const esbuild = loadEsbuild();
  const entryCode = `
    export { createStudioDocument, addLayer } from '@/domain/documents';
    export { renderDocument } from '@/editor/renderer';
    export {
      renderDocumentByTiles,
      exportDocumentTiled,
      renderDocumentToRgba,
    } from '@/export/renderers/TiledExporter';
    export { encodePng } from '@/export/encoders/ImageEncoders';
    export {
      ObjectUrlRegistry,
      estimateRgbaBytes,
      checkCanvasSafety,
    } from '@/processing/raster/MemoryGuard';
  `;

  const result = await esbuild.build({
    stdin: {
      contents: entryCode,
      resolveDir: ROOT_DIR,
      sourcefile: 'psnap-bench-entry.ts',
      loader: 'ts',
    },
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'PSnapBench',
    platform: 'browser',
    target: 'es2022',
    tsconfig: path.join(ROOT_DIR, 'tsconfig.json'),
  });

  return result.outputFiles[0]?.text ?? '';
}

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

function buildBenchDoc(width: number, height: number): Record<string, unknown> {
  const sx = width / 1200;
  const sy = height / 800;
  return {
    schemaVersion: 1,
    id: `bench_${width}x${height}`,
    name: 'Parity Bench',
    createdAt: 1,
    updatedAt: 8,
    revision: 7,
    canvas: {
      width,
      height,
      background: {
        type: 'linear-gradient',
        angleDeg: 135,
        stops: [
          { offset: 0, color: '#050507' },
          { offset: 0.5, color: '#13131b' },
          { offset: 1, color: '#241c3a' },
        ],
      },
    },
    layers: [
      {
        id: 'frame_1',
        name: 'Browser Frame',
        type: 'frame',
        frameKind: 'browser',
        theme: 'dark',
        title: 'P-Snap Bench',
        addressLabel: 'https://local.test/dashboard',
        padding: 0,
        showControls: true,
        childLayerIds: ['img_1'],
        visible: true,
        locked: false,
        opacity: 1,
        borderRadius: Math.round(14 * sx),
        transform: {
          x: 100 * sx,
          y: 80 * sy,
          width: 1000 * sx,
          height: 640 * sy,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
        },
      },
      {
        id: 'img_1',
        name: 'Hero Fixture',
        type: 'image',
        assetId: 'hero',
        fit: 'cover',
        visible: true,
        locked: false,
        opacity: 1,
        borderRadius: Math.round(6 * sx),
        transform: {
          x: 100 * sx,
          y: 124 * sy,
          width: 1000 * sx,
          height: 596 * sy,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
        },
      },
      {
        id: 'txt_1',
        name: 'Headline',
        type: 'text',
        text: 'Beyond screenshots.',
        visible: true,
        locked: false,
        opacity: 1,
        backgroundColor: 'rgba(12, 12, 17, 0.85)',
        padding: { top: 8 * sy, right: 16 * sx, bottom: 8 * sy, left: 16 * sx },
        transform: {
          x: 140 * sx,
          y: 160 * sy,
          width: 380 * sx,
          height: 64 * sy,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
        },
        style: {
          fontFamily: 'sans-serif',
          fontSize: Math.round(28 * sy),
          fontWeight: 700,
          lineHeight: 1.2,
          color: '#F4F4F8',
          align: 'left',
        },
      },
      {
        id: 'ann_arrow',
        name: 'Arrow',
        type: 'annotation',
        kind: 'arrow',
        points: [
          { x: 0, y: 0 },
          { x: 180 * sx, y: 90 * sy },
        ],
        arrowHead: 'triangle',
        stroke: { color: '#B9A6FF', width: 4 * sx, lineCap: 'round', lineJoin: 'round' },
        visible: true,
        locked: false,
        opacity: 1,
        transform: {
          x: 380 * sx,
          y: 260 * sy,
          width: 180 * sx,
          height: 90 * sy,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
        },
      },
      {
        id: 'ann_step',
        name: 'Step 1',
        type: 'annotation',
        kind: 'step',
        stepNumber: 1,
        fill: '#B9A6FF',
        textColor: '#050507',
        stroke: { color: '#F4F4F8', width: 2 },
        visible: true,
        locked: false,
        opacity: 1,
        transform: {
          x: 560 * sx,
          y: 240 * sy,
          width: 42 * sx,
          height: 42 * sy,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
        },
      },
      {
        id: 'ann_callout',
        name: 'Callout',
        type: 'annotation',
        kind: 'callout',
        text: 'Redacted field',
        fill: '#13131b',
        textColor: '#F4F4F8',
        stroke: { color: '#B9A6FF', width: 2 },
        visible: true,
        locked: false,
        opacity: 1,
        transform: {
          x: 640 * sx,
          y: 380 * sy,
          width: 240 * sx,
          height: 72 * sy,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
        },
      },
      {
        id: 'redact_1',
        name: 'Opaque Mask',
        type: 'redaction',
        mode: 'mask',
        color: '#050507',
        visible: true,
        locked: false,
        opacity: 0.25,
        transform: {
          x: 640 * sx,
          y: 500 * sy,
          width: 220 * sx,
          height: 48 * sy,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
        },
      },
    ],
  };
}

test.describe('Studio Pixel Parity & Real Chromium Benchmarks', () => {
  test('verifies preview-vs-tiled-export pixel parity and measures 1080p/4K export, pan/zoom FPS, and memory', async ({
    browser,
  }) => {
    const harnessJs = await bundleRendererHarness();
    const heroBase64 = fs.readFileSync(HERO_FIXTURE_PATH).toString('base64');
    const host = collectHostEnvironment();
    const chromiumVersion = browser.version();

    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.setContent(
      '<!doctype html><html><body><canvas id="preview"></canvas></body></html>',
    );
    await page.addScriptTag({ content: harnessJs });

    // Load fixture bitmap once
    await page.evaluate(async (b64) => {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: 'image/png' });
      const bitmap = await createImageBitmap(blob);
      (window as unknown as Record<string, unknown>).__heroBitmap = bitmap;
    }, heroBase64);

    // 1. REAL PIXEL PARITY: Single-pass preview Canvas2D vs tiled export OffscreenCanvas
    const parity = await page.evaluate(
      async (doc) => {
        const { renderDocument, renderDocumentToRgba } = (
          window as unknown as {
            PSnapBench: Record<string, (...args: unknown[]) => unknown>;
          }
        ).PSnapBench;
        const hero = (window as unknown as Record<string, unknown>).__heroBitmap;

        const previewCanvas = document.getElementById('preview') as HTMLCanvasElement;
        previewCanvas.width = 1200;
        previewCanvas.height = 800;
        const pCtx = previewCanvas.getContext('2d')!;
        pCtx.clearRect(0, 0, 1200, 800);
        renderDocument(pCtx, doc, { hero }, { includeCheckerboard: false, includeGuides: false });
        const previewRgba = pCtx.getImageData(0, 0, 1200, 800).data;

        const tiled = (await renderDocumentToRgba(
          doc,
          { hero },
          {
            scale: 1,
            forceTiling: true,
            maxTileSize: 512,
          },
        )) as { data: Uint8ClampedArray; width: number; height: number };

        // Also render single-pass OffscreenCanvas to distinguish HTMLCanvas vs OffscreenCanvas AA from tile seam drift
        const singleOff = (await renderDocumentToRgba(
          doc,
          { hero },
          {
            scale: 1,
            forceTiling: false,
            maxTileSize: 4096,
          },
        )) as { data: Uint8ClampedArray; width: number; height: number };

        // Check opaque redaction mask pixel (inside x=700, y=520) is strictly solid #050507 alpha=255
        const maskIdx = (520 * 1200 + 700) * 4;
        const maskPixel = [
          tiled.data[maskIdx],
          tiled.data[maskIdx + 1],
          tiled.data[maskIdx + 2],
          tiled.data[maskIdx + 3],
        ];

        // Compare full RGBA buffers directly in Chromium memory (avoids serializing 7.6M ints over IPC)
        const diffStats = (a: Uint8ClampedArray, b: Uint8ClampedArray) => {
          let diffPixelCount = 0;
          let sumR = 0;
          let sumG = 0;
          let sumB = 0;
          let sumA = 0;
          let maxAbsDelta = 0;
          let alphaPreserved = true;
          let minX = w;
          let minY = h;
          let maxX = -1;
          let maxY = -1;
          const samples: Array<{ x: number; y: number; a: number[]; b: number[] }> = [];
          for (let y = 0; y < h; y += 1) {
            for (let x = 0; x < w; x += 1) {
              const i = (y * w + x) * 4;
              const dr = Math.abs(a[i] - b[i]);
              const dg = Math.abs(a[i + 1] - b[i + 1]);
              const db = Math.abs(a[i + 2] - b[i + 2]);
              const da = Math.abs(a[i + 3] - b[i + 3]);
              sumR += dr;
              sumG += dg;
              sumB += db;
              sumA += da;
              if (da > 0) alphaPreserved = false;
              const pMax = Math.max(dr, dg, db, da);
              if (pMax > maxAbsDelta) maxAbsDelta = pMax;
              if (pMax > 0) {
                diffPixelCount += 1;
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
                if (samples.length < 5) {
                  samples.push({
                    x,
                    y,
                    a: [a[i], a[i + 1], a[i + 2], a[i + 3]],
                    b: [b[i], b[i + 1], b[i + 2], b[i + 3]],
                  });
                }
              }
            }
          }
          return {
            diffPixelCount,
            meanAbsDelta: (sumR + sumG + sumB + sumA) / (totalPixels * 4),
            maxAbsDelta,
            alphaPreserved,
            bbox:
              maxX >= 0
                ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
                : null,
            samples,
          };
        };

        const w = tiled.width;
        const h = tiled.height;
        const totalPixels = w * h;
        const previewVsTiled = diffStats(previewRgba, tiled.data);
        const singleOffVsTiled = diffStats(singleOff.data, tiled.data);

        return {
          width: w,
          height: h,
          totalPixels,
          ...previewVsTiled,
          singleOffVsTiled,
          maskPixel,
        };
      },
      buildBenchDoc(1200, 800),
    );

    const cmp = parity;

    // Mask must be strictly opaque #050507 regardless of layer.opacity=0.25
    expect.soft(parity.maskPixel).toEqual([5, 5, 7, 255]);
    expect.soft(cmp.meanAbsDelta).toBeLessThanOrEqual(1 / 255);
    expect.soft(cmp.alphaPreserved).toBe(true);

    // 2. Verify lossless transparent PNG preserves alpha = 0 without checkerboard bleed
    const transparentCheck = await page.evaluate(async () => {
      const { createStudioDocument, exportDocumentTiled } = (
        window as unknown as {
          PSnapBench: Record<string, (...args: unknown[]) => unknown>;
        }
      ).PSnapBench;
      const doc = createStudioDocument({
        id: 'alpha_doc',
        width: 200,
        height: 150,
        background: { type: 'transparent' },
      });
      const res = (await exportDocumentTiled(doc, {}, { format: 'png', scale: 1 })) as {
        encoded: { blob: Blob };
      };
      const buf = new Uint8Array(await res.encoded.blob.arrayBuffer());
      return Array.from(buf);
    });
    const decodedAlphaPng = PNG.sync.read(Buffer.from(transparentCheck));
    expect(decodedAlphaPng.width).toBe(200);
    expect(decodedAlphaPng.height).toBe(150);
    expect(decodedAlphaPng.data[3]).toBe(0); // transparent top-left pixel alpha

    // 3. Real 1080p & 4K PNG export + 60 FPS pan/zoom frame budget + ObjectURL leak check
    const benchData = await page.evaluate(
      async ({ doc1080, doc4k }) => {
        const bench = (
          window as unknown as {
            PSnapBench: {
              renderDocument: (...args: unknown[]) => unknown;
              exportDocumentTiled: (...args: unknown[]) => Promise<{
                encoded: { byteSize: number };
                tilesRendered: number;
                usedTiling: boolean;
              }>;
              ObjectUrlRegistry: new () => {
                create(b: Blob): string;
                revokeAll(): number;
                readonly size: number;
              };
            };
          }
        ).PSnapBench;
        const hero = (window as unknown as Record<string, unknown>).__heroBitmap;

        // Warmup + 5 samples for 1080p PNG export
        await bench.exportDocumentTiled(doc1080, { hero }, { format: 'png', scale: 1 });
        const export1080Ms: number[] = [];
        let last1080Bytes = 0;
        for (let i = 0; i < 5; i += 1) {
          const t0 = performance.now();
          const res = await bench.exportDocumentTiled(
            doc1080,
            { hero },
            { format: 'png', scale: 1 },
          );
          export1080Ms.push(performance.now() - t0);
          last1080Bytes = res.encoded.byteSize;
        }

        // Warmup + 5 samples for 4K PNG export
        await bench.exportDocumentTiled(doc4k, { hero }, { format: 'png', scale: 1 });
        const export4kMs: number[] = [];
        let last4kBytes = 0;
        let last4kTiles = 0;
        for (let i = 0; i < 5; i += 1) {
          const t0 = performance.now();
          const res = await bench.exportDocumentTiled(doc4k, { hero }, { format: 'png', scale: 1 });
          export4kMs.push(performance.now() - t0);
          last4kBytes = res.encoded.byteSize;
          last4kTiles = res.tilesRendered;
        }

        // 24-frame pan/zoom render loop with explicit pixel readback flush for honest rasterization timing
        const stage = document.getElementById('preview') as HTMLCanvasElement;
        stage.width = 1280;
        stage.height = 800;
        const sCtx = stage.getContext('2d', { willReadFrequently: false })!;
        const frameMs: number[] = [];
        for (let i = 0; i < 24; i += 1) {
          const t0 = performance.now();
          sCtx.clearRect(0, 0, 1280, 800);
          bench.renderDocument(
            sCtx,
            doc1080,
            { hero },
            {
              viewport: { panX: i * 8, panY: i * 4, zoom: 0.65 + i * 0.015 },
              includeCheckerboard: false,
              includeGuides: true,
            },
          );
          sCtx.getImageData(0, 0, 1, 1); // force Chromium to flush queued Canvas2D draw ops
          frameMs.push(performance.now() - t0);
        }

        // ObjectURL leak check
        const registry = new bench.ObjectUrlRegistry();
        for (let i = 0; i < 20; i += 1) {
          registry.create(new Blob([new Uint8Array(1024)], { type: 'image/png' }));
        }
        const createdCount = registry.size;
        const revokedCount = registry.revokeAll();
        const remainingCount = registry.size;

        const perfMem = (
          performance as unknown as {
            memory?: { usedJSHeapSize: number; totalJSHeapSize: number };
          }
        ).memory;

        return {
          export1080Ms,
          export4kMs,
          frameMs,
          last1080Bytes,
          last4kBytes,
          last4kTiles,
          objectUrls: { createdCount, revokedCount, remainingCount },
          heapBytes: perfMem ? perfMem.usedJSHeapSize : null,
        };
      },
      {
        doc1080: buildBenchDoc(1920, 1080),
        doc4k: buildBenchDoc(3840, 2160),
      },
    );

    expect(benchData.objectUrls.createdCount).toBe(20);
    expect(benchData.objectUrls.revokedCount).toBe(20);
    expect(benchData.objectUrls.remainingCount).toBe(0);

    const summaries: BenchmarkSummary[] = [
      summarizeSamples('Editor pan/zoom draw (1280x800)', benchData.frameMs, 16.67),
      summarizeSamples('1080p PNG export', benchData.export1080Ms, 2000),
      summarizeSamples('4K PNG export (tiled)', benchData.export4kMs, 5000),
    ];

    // Also measure live built MV3 extension if .output/chrome-mv3 exists
    let extContext: BrowserContext | null = null;
    if (fs.existsSync(path.join(EXT_DIR, 'manifest.json'))) {
      const execPath = resolveChromiumPath();
      const userDataDir = path.join(ROOT_DIR, '.pw-perf-profile');
      fs.rmSync(userDataDir, { recursive: true, force: true });
      try {
        extContext = await chromium.launchPersistentContext(userDataDir, {
          headless: false,
          ...(execPath ? { executablePath: execPath } : {}),
          args: [
            '--headless=new',
            `--disable-extensions-except=${EXT_DIR}`,
            `--load-extension=${EXT_DIR}`,
            '--no-sandbox',
          ],
        });

        let [sw] = extContext.serviceWorkers();
        if (!sw) sw = await extContext.waitForEvent('serviceworker', { timeout: 10_000 });
        const extId = sw.url().split('/')[2];

        // Warm popup open (<250ms)
        const popupPage = await extContext.newPage();
        await popupPage.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'load' });
        const popupSamples: number[] = [];
        for (let i = 0; i < 5; i += 1) {
          const t0 = Date.now();
          await popupPage.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'load' });
          await popupPage.waitForSelector('button');
          popupSamples.push(Date.now() - t0);
        }
        summaries.unshift(summarizeSamples('Warm popup open', popupSamples, 250));
        await popupPage.close();

        // Viewport capture (<1000ms) via CDP Page.captureScreenshot
        const capPage = await extContext.newPage();
        await capPage.setViewportSize({ width: 1280, height: 800 });
        await capPage.setContent(
          '<div style="width:1280px;height:800px;background:linear-gradient(135deg,#050507,#241c3a);color:#F4F4F8;padding:48px;font:700 40px sans-serif">P-Snap Capture Bench</div>',
        );
        const cdp = await extContext.newCDPSession(capPage);
        await cdp.send('Page.captureScreenshot', { format: 'png' }); // warmup
        const captureSamples: number[] = [];
        for (let i = 0; i < 5; i += 1) {
          const t0 = Date.now();
          await cdp.send('Page.captureScreenshot', { format: 'png' });
          captureSamples.push(Date.now() - t0);
        }
        summaries.push(summarizeSamples('Viewport capture (1280x800)', captureSamples, 1000));
        await capPage.close();

        // Studio open with typical image (<1500ms)
        const studioPage = await extContext.newPage();
        await studioPage.goto(`chrome-extension://${extId}/studio.html`, { waitUntil: 'load' });
        const studioSamples: number[] = [];
        for (let i = 0; i < 5; i += 1) {
          const t0 = Date.now();
          await studioPage.goto(`chrome-extension://${extId}/studio.html`, { waitUntil: 'load' });
          await studioPage.waitForSelector('canvas');
          studioSamples.push(Date.now() - t0);
        }
        summaries.push(summarizeSamples('Studio open (warm)', studioSamples, 1500));
        await studioPage.close();
      } finally {
        if (extContext) await extContext.close();
        try {
          fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        } catch {
          // Ignore transient Windows GPUCache file lock on Chromium teardown.
        }
      }
    }

    const output = [
      '\n[PERF:CHROMIUM]',
      JSON.stringify({
        host,
        chromiumVersion,
        parity: {
          meanAbsDelta: cmp.meanAbsDelta,
          maxAbsDelta: cmp.maxAbsDelta,
          diffPixelCount: cmp.diffPixelCount,
          bbox: cmp.bbox,
          samples: cmp.samples,
          singleOffVsTiled: cmp.singleOffVsTiled,
          alphaPreserved: cmp.alphaPreserved,
          maskPixel: parity.maskPixel,
        },
        bytes: {
          png1080: benchData.last1080Bytes,
          png4k: benchData.last4kBytes,
          tiles4k: benchData.last4kTiles,
        },
        heapBytes: benchData.heapBytes,
        objectUrls: benchData.objectUrls,
      }),
      formatBenchmarkTable(summaries),
      '',
    ].join('\n');
    process.stdout.write(output);

    await context.close();
  });
});
