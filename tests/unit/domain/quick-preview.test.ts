import { describe, expect, it } from 'vitest';
import {
  quickPreviewAnnotationSchema,
  quickPreviewAnnotationsToLayers,
  type LayerTransform,
  type QuickPreviewAnnotation,
} from '@/domain/documents';
import { captureDestinationSchema, captureRequestSchema } from '@/domain/capture';
import { isSenderAllowed, validateMessage } from '@/messaging/validation';

describe('Quick Preview domain contracts & messaging schemas', () => {
  it('accepts preview capture destination and autoCopy flag', () => {
    expect(captureDestinationSchema.parse('preview')).toBe('preview');
    const req = captureRequestSchema.parse({
      id: 'cap-qp-1',
      tabId: 12,
      mode: 'viewport',
      destination: 'preview',
      autoCopy: true,
    });
    expect(req.destination).toBe('preview');
    expect(req.autoCopy).toBe(true);
  });

  it('validates all 5 QuickPreviewAnnotation variants and rejects invalid payloads', () => {
    const valid: QuickPreviewAnnotation[] = [
      {
        id: 'a-draw',
        tool: 'draw',
        color: '#F87171',
        strokeWidth: 4,
        points: [
          { x: 10, y: 20 },
          { x: 50, y: 60 },
        ],
      },
      {
        id: 'a-rect',
        tool: 'rect',
        color: '#B9A6FF',
        strokeWidth: 3,
        x: 20,
        y: 30,
        width: 120,
        height: 80,
      },
      {
        id: 'a-arrow',
        tool: 'arrow',
        color: '#34D399',
        strokeWidth: 5,
        x1: 10,
        y1: 10,
        x2: 110,
        y2: 60,
      },
      {
        id: 'a-hl',
        tool: 'highlight',
        color: '#FBBF24',
        strokeWidth: 16,
        points: [
          { x: 100, y: 40 },
          { x: 240, y: 40 },
        ],
      },
      {
        id: 'a-blur',
        tool: 'blur',
        intensity: 14,
        x: 80,
        y: 90,
        width: 150,
        height: 40,
      },
    ];

    for (const item of valid) {
      expect(quickPreviewAnnotationSchema.safeParse(item).success).toBe(true);
    }

    expect(
      quickPreviewAnnotationSchema.safeParse({
        id: 'bad-draw',
        tool: 'draw',
        color: '#fff',
        strokeWidth: 0,
        points: [],
      }).success,
    ).toBe(false);

    expect(
      quickPreviewAnnotationSchema.safeParse({
        id: 'bad-blur',
        tool: 'blur',
        intensity: 500,
        x: 0,
        y: 0,
        width: -5,
        height: 10,
      }).success,
    ).toBe(false);
  });

  it('converts all 5 Quick Preview annotations into accurately scaled Studio layers', () => {
    const imageTransform: LayerTransform = {
      x: 100,
      y: 50,
      width: 500,
      height: 250,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
    };
    const naturalSize = { width: 1000, height: 500 };

    const layers = quickPreviewAnnotationsToLayers(
      [
        {
          id: 'd1',
          tool: 'draw',
          color: '#F87171',
          strokeWidth: 6,
          points: [
            { x: 100, y: 100 },
            { x: 300, y: 200 },
          ],
        },
        {
          id: 'r1',
          tool: 'rect',
          color: '#B9A6FF',
          strokeWidth: 4,
          x: 200,
          y: 100,
          width: 400,
          height: 200,
        },
        {
          id: 'ar1',
          tool: 'arrow',
          color: '#34D399',
          strokeWidth: 6,
          x1: 100,
          y1: 200,
          x2: 500,
          y2: 300,
        },
        {
          id: 'h1',
          tool: 'highlight',
          color: '#FBBF24',
          strokeWidth: 8,
          points: [
            { x: 200, y: 100 },
            { x: 600, y: 100 },
          ],
        },
        {
          id: 'b1',
          tool: 'blur',
          intensity: 16,
          x: 400,
          y: 200,
          width: 200,
          height: 100,
        },
      ],
      imageTransform,
      naturalSize,
    );

    expect(layers).toHaveLength(5);

    const draw = layers[0]!;
    expect(draw.type).toBe('annotation');
    expect(draw.transform).toMatchObject({ x: 150, y: 100, width: 100, height: 50 });
    if (draw.type === 'annotation') {
      expect(draw.kind).toBe('freehand');
      expect(draw.points).toEqual([
        { x: 0, y: 0 },
        { x: 100, y: 50 },
      ]);
      expect(draw.stroke.width).toBe(3);
    }

    const rect = layers[1]!;
    expect(rect.type).toBe('shape');
    expect(rect.transform).toMatchObject({ x: 200, y: 100, width: 200, height: 100 });
    if (rect.type === 'shape') {
      expect(rect.shape).toBe('rect');
      expect(rect.stroke?.color).toBe('#B9A6FF');
      expect(rect.stroke?.width).toBe(2);
    }

    const arrow = layers[2]!;
    expect(arrow.type).toBe('annotation');
    expect(arrow.transform).toMatchObject({ x: 150, y: 150, width: 200, height: 50 });
    if (arrow.type === 'annotation') {
      expect(arrow.kind).toBe('arrow');
      expect(arrow.arrowHead).toBe('triangle');
    }

    const highlight = layers[3]!;
    expect(highlight.type).toBe('annotation');
    expect(highlight.opacity).toBeCloseTo(0.38, 2);
    if (highlight.type === 'annotation') {
      expect(highlight.kind).toBe('freehand');
      expect(highlight.stroke.color).toBe('#FBBF24');
    }

    const blur = layers[4]!;
    expect(blur.type).toBe('redaction');
    expect(blur.transform).toMatchObject({ x: 300, y: 150, width: 100, height: 50 });
    if (blur.type === 'redaction') {
      expect(blur.mode).toBe('blur');
      expect(blur.intensity).toBe(16);
    }
  });

  it('validates preview:copy, preview:download, and preview:open-studio messages from content scripts', () => {
    expect(isSenderAllowed('preview:copy', 'content')).toBe(true);
    expect(isSenderAllowed('preview:download', 'content')).toBe(true);
    expect(isSenderAllowed('preview:open-studio', 'content')).toBe(true);
    expect(isSenderAllowed('preview:copy', 'offscreen')).toBe(false);

    expect(
      validateMessage({
        protocolVersion: 1,
        requestId: 'r-copy-1',
        type: 'preview:copy',
        payload: { dataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
      }).ok,
    ).toBe(true);

    expect(
      validateMessage({
        protocolVersion: 1,
        requestId: 'r-dl-1',
        type: 'preview:download',
        payload: {
          captureId: 'cap-1',
          dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
          filename: 'snap.png',
        },
      }).ok,
    ).toBe(true);

    expect(
      validateMessage({
        protocolVersion: 1,
        requestId: 'r-studio-1',
        type: 'preview:open-studio',
        payload: {
          captureId: 'cap-1',
          assetId: 'asset-1',
          annotations: [
            {
              id: 'r1',
              tool: 'rect',
              color: '#F87171',
              strokeWidth: 4,
              x: 0,
              y: 0,
              width: 50,
              height: 30,
            },
          ],
        },
      }).ok,
    ).toBe(true);
  });
});
