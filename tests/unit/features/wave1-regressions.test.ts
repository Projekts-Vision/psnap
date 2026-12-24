import { describe, expect, it } from 'vitest';
import { STARTER_BRAND_KITS } from '@/domain/brand-kits';
import { createStudioDocument, type RedactionLayer } from '@/domain/documents';
import { applyBrandKitToDocument } from '@/features/brand-kits/BrandKitApplier';
import { composeComparisonDocument } from '@/features/comparisons/ComparisonEngine';
import {
  formatSpecLayers,
  snapshotToStyleMetrics,
} from '@/features/developer-lens/StyleSpecFormatter';
import {
  mapDomRectToCanvas,
  masksFromRedactionLayers,
} from '@/features/privacy-shield/RedactionWorkflow';
import {
  FRAME_SPECS,
  composeShowcaseDocument,
} from '@/features/responsive-showcase/ShowcaseComposer';
import {
  StepSessionController,
  createEmptyStepSession,
} from '@/features/step-builder/StepSessionController';

describe('Features Wave 1 deep-audit regressions (#128, #129, #134)', () => {
  it('StepSessionController preserves spaces while typing guide and step titles (#128)', () => {
    const ctrl = new StepSessionController(createEmptyStepSession({ title: 'My' }));
    ctrl.setTitle('My Guide ');
    expect(ctrl.getSession().title).toBe('My Guide ');
    const step = ctrl.addCapturedStep({ assetId: 'a1', title: 'Step' });
    ctrl.updateStep(step.id, { title: 'Open Menu ' });
    expect(ctrl.getSession().steps[0]?.title).toBe('Open Menu ');
  });

  it('StyleSpecFormatter keeps measurement bar points layer-local and maps snapshot safely (#129)', () => {
    const metrics = snapshotToStyleMetrics({
      tagName: 'button',
      selector: '.btn',
      rect: { x: 40, y: 80, width: 160, height: 40 },
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
      padding: { top: 8, right: 16, bottom: 8, left: 16 },
      borderRadius: '8px',
      fontFamily: 'Outfit',
      fontSize: '14px',
      fontWeight: '600',
      lineHeight: '20px',
      color: '#F4F4F8',
      backgroundColor: '#050507',
    });
    expect(Number.isFinite(metrics.fontSize)).toBe(true);
    expect(metrics.borderRadius.topLeft).toBe(8);

    const layers = formatSpecLayers(metrics, { dimensions: true });
    const measurement = layers.find((l) => l.type === 'annotation' && l.kind === 'measurement');
    expect(measurement).toBeDefined();
    if (measurement && measurement.type === 'annotation') {
      expect(measurement.points?.[0]?.x).toBe(0);
    }
  });

  it('RedactionWorkflow maps HiDPI DOM rects and manual canvas RedactionLayers to raster masks (#129)', () => {
    const geometry = {
      transform: { x: 100, y: 50, width: 640, height: 360, rotation: 0, scaleX: 1, scaleY: 1 },
      naturalWidth: 1280,
      naturalHeight: 720,
    };
    const canvasRect = mapDomRectToCanvas({ x: 10, y: 20, width: 100, height: 30 }, geometry, {
      devicePixelRatio: 2,
      scrollX: 0,
      scrollY: 0,
      isDocumentSpace: false,
    });
    expect(canvasRect.x).toBeCloseTo(110, 1);
    expect(canvasRect.y).toBeCloseTo(70, 1);

    const manual: RedactionLayer = {
      id: 'm1',
      type: 'redaction',
      name: 'Manual Mask',
      visible: true,
      locked: false,
      opacity: 1,
      transform: { x: 150, y: 100, width: 80, height: 40, rotation: 0, scaleX: 1, scaleY: 1 },
      mode: 'mask',
      color: '#050507',
    };
    const masks = masksFromRedactionLayers([manual], geometry);
    expect(masks[0]?.x).toBeCloseTo(100, 1);
    expect(masks[0]?.y).toBeCloseTo(100, 1);
    expect(masks[0]?.width).toBeCloseTo(160, 1);
    expect(masks[0]?.height).toBeCloseTo(80, 1);
  });

  it('ShowcaseComposer uses runtime /frames/ URLs, ComparisonEngine avoids silent split fallback, and BrandKitApplier updates frameKind (#134)', () => {
    expect(FRAME_SPECS.browser.assetPathDark.startsWith('/frames/')).toBe(true);
    expect(FRAME_SPECS.mobile.assetPathDark.startsWith('/frames/')).toBe(true);

    const showcase = composeShowcaseDocument({
      templateId: 'desktop-mobile',
      captures: [
        {
          id: 'd1',
          label: 'Desktop',
          assetId: 'ad',
          cssDimensions: { width: 1280, height: 720 },
          pixelDimensions: { width: 2560, height: 1440 },
          devicePixelRatio: 2,
        },
        {
          id: 'm1',
          label: 'Mobile',
          assetId: 'am',
          cssDimensions: { width: 390, height: 844 },
          pixelDimensions: { width: 780, height: 1688 },
          devicePixelRatio: 2,
          mobile: true,
        },
      ],
    });
    expect(showcase.layers.filter((l) => l.type === 'frame')).toHaveLength(2);

    const noHeatmap = composeComparisonDocument({
      mode: 'pixel-diff',
      alignment: 'center',
      before: { label: 'Before', assetId: 'a', width: 400, height: 300 },
      after: { label: 'After', assetId: 'b', width: 600, height: 300 },
    });
    expect(noHeatmap.layers.some((l) => l.name === 'Split Divider')).toBe(false);

    const doc = createStudioDocument({
      name: 'Frame Update',
      width: 1000,
      height: 700,
      layers: [
        {
          id: 'f1',
          type: 'frame',
          name: 'Frame',
          visible: true,
          locked: false,
          opacity: 1,
          transform: { x: 40, y: 40, width: 800, height: 500, rotation: 0, scaleX: 1, scaleY: 1 },
          frameKind: 'none',
          theme: 'dark',
          backgroundColor: '#111116',
          borderColor: '#ffffff1a',
          borderRadius: 0,
          chromeHeight: 0,
          padding: 0,
          showControls: false,
          childLayerIds: [],
        },
      ],
    });
    const starter = STARTER_BRAND_KITS[0]!;
    const applied = applyBrandKitToDocument(doc, starter, { applyFrameStyle: true });
    const frame = applied.layers.find((l) => l.type === 'frame');
    expect(frame && frame.type === 'frame' ? frame.frameKind : undefined).toBe(
      starter.frameStyle.kind,
    );
  });
});
