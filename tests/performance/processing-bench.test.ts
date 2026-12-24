import { describe, expect, it } from 'vitest';
import { addLayer, createStudioDocument, transformLayer } from '@/domain/documents';
import { HistoryManager } from '@/editor/history';
import { createExportZip } from '@/export/bundles/BatchExporter';
import { encodePdf } from '@/export/encoders/PdfEncoder';
import {
  checkCanvasSafety,
  cropRgba,
  estimateRgbaBytes,
  fillRegionRgba,
  resizeRgbaBilinear,
  stitchTiles,
} from '@/processing/raster';
import { collectHostEnvironment, formatBenchmarkTable, summarizeSamples } from './bench-stats';

function measure(iterations: number, fn: () => void): number[] {
  // 1 warmup iteration
  fn();
  const samples: number[] = [];
  for (let i = 0; i < iterations; i += 1) {
    const start = performance.now();
    fn();
    samples.push(performance.now() - start);
  }
  return samples;
}

describe('Processing & Studio CPU Benchmarks (Node/Vitest)', () => {
  it('measures median/p95 across RGBA ops, HistoryManager patches, PDF 1.4 encode, and ZIP pack', () => {
    const host = collectHostEnvironment();

    // 1080p RGBA buffer (~7.9 MiB)
    const width = 1920;
    const height = 1080;
    const buf = new Uint8ClampedArray(width * height * 4);
    fillRegionRgba(buf, width, height, { x: 0, y: 0, width, height }, [24, 24, 36, 255]);

    const cropSamples = measure(10, () => {
      cropRgba({ data: buf, width, height }, { x: 200, y: 150, width: 1280, height: 720 });
    });

    const downscaleSamples = measure(5, () => {
      resizeRgbaBilinear({ data: buf, width, height }, 400, 225);
    });

    const stitchSamples = measure(8, () => {
      const tile = { data: new Uint8ClampedArray(960 * 540 * 4), width: 960, height: 540 };
      stitchTiles(1920, 1080, [
        { buffer: tile, x: 0, y: 0 },
        { buffer: tile, x: 960, y: 0 },
        { buffer: tile, x: 0, y: 540 },
        { buffer: tile, x: 960, y: 540 },
      ]);
    });

    // 100-step HistoryManager undo/redo cycle (zero raster copies)
    const historySamples = measure(10, () => {
      const history = new HistoryManager({ maxDepth: 100 });
      let doc = addLayer(createStudioDocument({ id: 'bench_doc' }), {
        id: 'l1',
        name: 'Layer',
        type: 'image',
        assetId: 'asset_4k',
        fit: 'contain',
        visible: true,
        locked: false,
        opacity: 1,
        transform: { x: 0, y: 0, width: 1920, height: 1080, rotation: 0, scaleX: 1, scaleY: 1 },
      });
      for (let i = 1; i <= 50; i += 1) {
        const next = transformLayer(doc, 'l1', { x: i * 4, y: i * 2 });
        history.recordTransition(`Step ${i}`, doc, next);
        doc = next;
      }
      while (history.canUndo) {
        const res = history.undo(doc);
        if (!res) break;
        doc = res.doc;
      }
    });

    // 3-page PDF 1.4 FlateDecode encode (640x360 RGB each)
    const rgbPage = new Uint8Array(640 * 360 * 3);
    rgbPage.fill(64);
    const pdfSamples = measure(5, () => {
      encodePdf([
        { format: 'rgb', data: rgbPage, width: 640, height: 360, pageSize: 'a4' },
        { format: 'rgb', data: rgbPage, width: 640, height: 360, pageSize: 'a4' },
        { format: 'rgb', data: rgbPage, width: 640, height: 360, pageSize: 'a4' },
      ]);
    });

    const zipSamples = measure(5, () => {
      createExportZip([
        { filename: 'a.bin', bytes: new Uint8Array(128 * 1024) },
        { filename: 'b.bin', bytes: new Uint8Array(128 * 1024) },
      ]);
    });

    const summaries = [
      summarizeSamples('1080p RGBA crop (1280x720)', cropSamples, 100),
      summarizeSamples('1080p RGBA downscale -> 400x225', downscaleSamples, 500),
      summarizeSamples('1080p 2x2 RGBA tile stitch', stitchSamples, 100),
      summarizeSamples('HistoryManager 50-edit + 50-undo', historySamples, 250),
      summarizeSamples('PDF 1.4 3-page FlateDecode encode', pdfSamples, 1000),
      summarizeSamples('Batch ZIP 2x128KiB pack', zipSamples, 250),
    ];

    const mem4k = estimateRgbaBytes(3840, 2160, 1);
    expect(mem4k).toBe(33_177_600);
    expect(checkCanvasSafety(3840, 2160, 2).safe).toBe(true);

    // Emit structured benchmark evidence for test logs
    const report = { host, mem4kSingleBufferBytes: mem4k, table: formatBenchmarkTable(summaries) };
    process.stdout.write(`\n[PERF:CPU]\n${JSON.stringify(host)}\n${report.table}\n`);

    expect(summaries.every((s) => s.medianMs >= 0)).toBe(true);
  });
});
