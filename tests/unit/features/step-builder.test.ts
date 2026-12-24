// @vitest-environment node
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  StepSessionController,
  createEmptyStepSession,
  createInMemoryStepStorage,
} from '@/features/step-builder/StepSessionController';
import {
  buildCombinedStepDocument,
  buildStepMarkdown,
  exportStepGuide,
  type StepAssetInput,
} from '@/features/step-builder/StepExporter';

// Minimal valid 1x1 PNG bytes for deterministic encoding without relying on browser Canvas2D.
const PNG_1X1 = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0, 5, 0,
  1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

function makeAssets(controller: StepSessionController): StepAssetInput[] {
  return controller.getSession().steps.map((step) => ({
    stepId: step.id,
    assetId: step.assetId,
    width: 1280,
    height: 720,
    encodedBytes: PNG_1X1,
    encodedFormat: 'png',
  }));
}

describe('Step Builder — numbering, reorder, and 4-format exports', () => {
  it('auto-numbers steps, renumbers cleanly on reorder and removal, and persists session state', async () => {
    const storage = createInMemoryStepStorage();
    const controller = new StepSessionController(
      createEmptyStepSession({ title: 'Onboarding Guide', description: 'First-run walkthrough.' }),
      storage,
    );

    const s1 = controller.addCapturedStep({
      assetId: 'a1',
      title: 'Open Popup',
      caption: 'Click P-Snap icon.',
    });
    const s2 = controller.addCapturedStep({
      assetId: 'a2',
      title: 'Select Region',
      caption: 'Drag selection box.',
    });
    const s3 = controller.addCapturedStep({
      assetId: 'a3',
      title: 'Export PNG',
      caption: 'Save cleanly.',
    });

    expect(controller.getSession().steps.map((s) => s.order)).toEqual([0, 1, 2]);

    // Move step 3 to index 0 -> automatic renumbering
    controller.reorderStep(2, 0);
    expect(controller.getSession().steps.map((s) => s.id)).toEqual([s3.id, s1.id, s2.id]);
    expect(controller.getSession().steps.map((s) => s.order)).toEqual([0, 1, 2]);

    controller.removeStep(s1.id);
    expect(controller.getSession().steps.map((s) => s.id)).toEqual([s3.id, s2.id]);
    expect(controller.getSession().steps.map((s) => s.order)).toEqual([0, 1]);

    await controller.persist();
    const reloaded = new StepSessionController(undefined, storage);
    await reloaded.load(controller.getSession().id);
    expect(reloaded.getSession().title).toBe('Onboarding Guide');
    expect(reloaded.getSession().steps).toHaveLength(2);
  });

  it('exports individual PNGs, combined StudioDocument, offline PDF, and Markdown + ./assets/ ZIP round-trip', async () => {
    const controller = new StepSessionController(
      createEmptyStepSession({
        title: 'Docs Walkthrough',
        description: 'Step-by-step export test.',
      }),
    );
    controller.addCapturedStep({ assetId: 'a1', title: 'Capture View', caption: 'First view.' });
    controller.addCapturedStep({ assetId: 'a2', title: 'Annotate', caption: 'Add callout.' });
    const session = controller.getSession();
    const assets = makeAssets(controller);

    // 1. Individual PNGs packaged in ZIP
    const indiv = await exportStepGuide(session, assets, {
      kind: 'individual',
      imageFormat: 'png',
    });
    expect(indiv.files.map((f) => f.filename)).toEqual(['step-01.png', 'step-02.png']);
    const indivUnzipped = unzipSync(new Uint8Array(await indiv.blob.arrayBuffer()));
    expect(Object.keys(indivUnzipped).sort()).toEqual(['step-01.png', 'step-02.png']);

    // 2. Combined annotated guide StudioDocument (vertical & grid-2)
    const combinedVertical = buildCombinedStepDocument(session, assets, { layout: 'vertical' });
    const combinedGrid = buildCombinedStepDocument(session, assets, { layout: 'grid-2' });
    expect(combinedVertical.layers.filter((l) => l.type === 'image')).toHaveLength(2);
    expect(combinedGrid.layers.filter((l) => l.type === 'annotation')).toHaveLength(2);
    expect(combinedGrid.canvas.width).toBeGreaterThan(combinedVertical.canvas.width);

    // 3. Offline PDF 1.4 export (using raw RGBA ImageData-compatible payload)
    const pdfAssets: StepAssetInput[] = session.steps.map((step) => ({
      stepId: step.id,
      assetId: step.assetId,
      width: 4,
      height: 4,
      imageData: {
        width: 4,
        height: 4,
        data: new Uint8ClampedArray(4 * 4 * 4).fill(200),
        colorSpace: 'srgb',
      } as ImageData,
    }));
    const pdf = await exportStepGuide(session, pdfAssets, { kind: 'pdf', pdfPageSize: 'a4' });
    expect(pdf.mimeType).toBe('application/pdf');
    expect(pdf.filename.endsWith('.pdf')).toBe(true);
    const pdfBytes = new Uint8Array(await pdf.blob.arrayBuffer());
    const pdfHeader = new TextDecoder().decode(pdfBytes.slice(0, 8));
    expect(pdfHeader).toBe('%PDF-1.4');
    const pdfText = new TextDecoder().decode(pdfBytes);
    expect(pdfText).toContain('%%EOF');
    expect(pdfText).toContain('xref');

    // 4. Markdown + ./assets/ ZIP round-trip
    const md = buildStepMarkdown(session, ['step-01.png', 'step-02.png']);
    expect(md).toContain('# Docs Walkthrough');
    expect(md).toContain('## 1. Capture View');
    expect(md).toContain('![Capture View](./assets/step-01.png)');
    expect(md).toContain('## 2. Annotate');

    const mdZip = await exportStepGuide(session, assets, { kind: 'markdown', imageFormat: 'png' });
    const unzipped = unzipSync(new Uint8Array(await mdZip.blob.arrayBuffer()));
    expect(Object.keys(unzipped).sort()).toEqual([
      'README.md',
      'assets/step-01.png',
      'assets/step-02.png',
    ]);
    const readmeText = new TextDecoder().decode(unzipped['README.md']);
    expect(readmeText).toContain('![Capture View](./assets/step-01.png)');
    expect(unzipped['assets/step-01.png']).toEqual(PNG_1X1);
  });

  it('rejects exporting an empty Step Builder session', async () => {
    const empty = createEmptyStepSession({ title: 'Empty' });
    await expect(exportStepGuide(empty, [], { kind: 'markdown' })).rejects.toThrow(/empty/i);
  });
});
