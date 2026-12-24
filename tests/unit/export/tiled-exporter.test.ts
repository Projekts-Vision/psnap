import { describe, expect, it, vi } from 'vitest';
import { addLayer, createStudioDocument, type ShapeLayer } from '@/domain/documents';
import {
  exportDocumentTileBuffers,
  exportDocumentTiled,
  renderDocumentToRgba,
  resolveExportDimensions,
} from '@/export/renderers/TiledExporter';
import type { CanvasFactory } from '@/processing/raster/ImageOps';
import { createCanvasSpy } from '../editor/canvas-spy';

function makeCanvasFactory(bytes = 256): CanvasFactory {
  return (w, h) => {
    const spy = createCanvasSpy(w, h);
    const canvas = spy.canvas as unknown as Record<string, unknown>;
    canvas.convertToBlob = vi.fn(async (opts?: { type?: string }) => {
      return new Blob([new Uint8Array(bytes)], { type: opts?.type ?? 'image/png' });
    });
    return canvas as unknown as HTMLCanvasElement;
  };
}

function makeDoc() {
  const shape: ShapeLayer = {
    id: 's1',
    name: 'Box',
    type: 'shape',
    shape: 'rect',
    fill: '#B9A6FF',
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x: 20, y: 20, width: 100, height: 80, rotation: 0, scaleX: 1, scaleY: 1 },
  };
  return addLayer(
    createStudioDocument({ id: 'd_tile', name: 'Tile Test', width: 640, height: 480 }),
    shape,
  );
}

describe('TiledExporter', () => {
  it('resolves dimensions across scale, targetWidth, targetHeight, and explicit dimensions', () => {
    const doc = makeDoc();
    expect(resolveExportDimensions(doc, { scale: 2 })).toEqual({
      outputWidth: 1280,
      outputHeight: 960,
      zoom: 2,
    });
    expect(resolveExportDimensions(doc, { targetWidth: 320 })).toEqual({
      outputWidth: 320,
      outputHeight: 240,
      zoom: 0.5,
    });
    expect(resolveExportDimensions(doc, { targetHeight: 960 })).toEqual({
      outputWidth: 1280,
      outputHeight: 960,
      zoom: 2,
    });
    expect(resolveExportDimensions(doc, { targetWidth: 500, targetHeight: 500 })).toEqual({
      outputWidth: 500,
      outputHeight: 500,
      zoom: 500 / 640,
    });
  });

  it('exports tiled PNG, tile RGBA buffers, and raw full RGBA with progress events', async () => {
    const doc = makeDoc();
    const factory = makeCanvasFactory(512);
    const stages: string[] = [];

    const result = await exportDocumentTiled(
      doc,
      {},
      {
        scale: 1,
        forceTiling: true,
        maxTileSize: 320,
        canvasFactory: factory,
        onProgress: (p) => stages.push(p.stage),
      },
    );
    expect(result.outputWidth).toBe(640);
    expect(result.outputHeight).toBe(480);
    expect(result.usedTiling).toBe(true);
    expect(result.tilesRendered).toBe(4);
    expect(result.encoded.mimeType).toBe('image/png');
    expect(stages).toContain('rendering');
    expect(stages).toContain('encoding');

    const tileBufs = await exportDocumentTileBuffers(
      doc,
      {},
      {
        scale: 1,
        forceTiling: true,
        maxTileSize: 320,
        canvasFactory: factory,
      },
    );
    expect(tileBufs.tiles).toHaveLength(4);

    const raw = await renderDocumentToRgba(
      doc,
      {},
      {
        scale: 1,
        forceTiling: true,
        maxTileSize: 320,
        canvasFactory: factory,
      },
    );
    expect(raw.width).toBe(640);
    expect(raw.height).toBe(480);
    expect(raw.data.length).toBe(640 * 480 * 4);
  });

  it('aborts cleanly and rejects outputs exceeding single-canvas side limit', async () => {
    const doc = makeDoc();
    const ac = new AbortController();
    ac.abort();
    await expect(
      exportDocumentTiled(doc, {}, { signal: ac.signal, canvasFactory: makeCanvasFactory() }),
    ).rejects.toThrow(/cancelled/i);

    await expect(
      exportDocumentTiled(
        doc,
        {},
        { targetWidth: 20_000, targetHeight: 1000, canvasFactory: makeCanvasFactory() },
      ),
    ).rejects.toThrow(RangeError);
  });
});
