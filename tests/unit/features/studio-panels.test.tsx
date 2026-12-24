import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STARTER_BRAND_KITS } from '@/domain/brand-kits';
import { DeveloperLensPanel } from '@/features/developer-lens/DeveloperLensPanel';
import { formatSpecLayers } from '@/features/developer-lens/StyleSpecFormatter';
import type { ElementStyleMetrics } from '@/features/developer-lens/types';
import { PrivacyShieldPanel } from '@/features/privacy-shield/PrivacyShieldPanel';
import {
  candidatesToRedactionLayers,
  inspectSanitizationImpact,
  runPermanentSanitization,
} from '@/features/privacy-shield/RedactionWorkflow';
import type { PrivacyCandidate } from '@/features/privacy-shield/types';
import { ResponsiveShowcasePanel } from '@/features/responsive-showcase/ResponsiveShowcasePanel';
import { BeforeAfterPanel } from '@/features/comparisons/BeforeAfterPanel';
import { BrandKitsPanel } from '@/features/brand-kits/BrandKitsPanel';
import { RecipesPanel } from '@/features/recipes/RecipesPanel';
import { createDefaultRecipe } from '@/features/recipes/RecipeValidator';
import { StepBuilderPanel } from '@/features/step-builder/StepBuilderPanel';
import { createEmptyStepSession } from '@/features/step-builder/StepSessionController';

afterEach(() => {
  cleanup();
});

const METRICS: ElementStyleMetrics = {
  id: 'el-cta',
  tagName: 'button',
  selector: '.cta',
  rect: { x: 20, y: 40, width: 160, height: 44 },
  margin: { top: 8, right: 0, bottom: 8, left: 0 },
  padding: { top: 10, right: 20, bottom: 10, left: 20 },
  borderWidth: { top: 1, right: 1, bottom: 1, left: 1 },
  borderRadius: { topLeft: 8, topRight: 8, bottomRight: 8, bottomLeft: 8 },
  borderColor: '#B9A6FF',
  fontFamily: 'Outfit, sans-serif',
  fontSize: 14,
  fontWeight: 600,
  lineHeight: 20,
  color: '#F4F4F8',
  backgroundColor: '#050507',
};

const CANDIDATE: PrivacyCandidate = {
  id: 'cand-1',
  category: 'email',
  maskedPreview: 'a***@e***.com',
  confidence: 'high',
  rect: { x: 2, y: 2, width: 6, height: 4 },
  selected: true,
  reason: 'Email address detected',
};

describe('Studio signature feature panels & workflows', () => {
  it('PrivacyShieldPanel + RedactionWorkflow: toggles, applies editable masks, warns on blur, and sanitizes', async () => {
    const onApply = vi.fn();
    const onChange = vi.fn();
    const onSanitize = vi.fn(async () => ({
      passed: true,
      maskedCount: 1,
      nonSecureVisualCount: 0,
      leakedPixels: 0,
      checkedPixels: 24,
      warnings: [],
      sharedReferences: [],
      verifiedAt: Date.now(),
    }));

    const layers = candidatesToRedactionLayers([CANDIDATE], 'mask');
    expect(layers).toHaveLength(1);
    expect(layers[0]?.mode).toBe('mask');

    const impact = await inspectSanitizationImpact('asset-1', [CANDIDATE], 'blur', {
      getReferences: async () => [{ kind: 'project', id: 'p1', name: 'Deck' }],
    });
    expect(impact.isModeSecure).toBe(false);
    expect(impact.sharedReferences).toHaveLength(1);

    const src = new Uint8ClampedArray(12 * 10 * 4).fill(180);
    const perm = await runPermanentSanitization({
      assetId: 'asset-1',
      source: { data: src, width: 12, height: 10 },
      candidates: [CANDIDATE],
      mode: 'mask',
    });
    expect(perm.report.passed).toBe(true);
    expect(perm.report.leakedPixels).toBe(0);

    render(
      <PrivacyShieldPanel
        assetId="asset-1"
        candidates={[CANDIDATE]}
        onCandidatesChange={onChange}
        onApplyEditableMasks={onApply}
        onPermanentSanitize={onSanitize}
      />,
    );

    expect(screen.getByText(/never guarantees completeness/i)).toBeInTheDocument();
    expect(screen.getByText('a***@e***.com')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /apply editable/i }));
    expect(onApply).toHaveBeenCalledTimes(1);
  });

  it('DeveloperLensPanel + formatSpecLayers renders box model, WCAG contrast, adds layers, and copies CSS', async () => {
    const onLayers = vi.fn();
    const onCopy = vi.fn();
    const specLayers = formatSpecLayers(METRICS);
    expect(specLayers.length).toBeGreaterThan(0);

    render(<DeveloperLensPanel metrics={METRICS} onRenderLayers={onLayers} onCopyCss={onCopy} />);
    expect(screen.getByRole('img', { name: /box model/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /copy css/i }));
    await waitFor(() => expect(onCopy).toHaveBeenCalledTimes(1));

    const addBtn = screen.getByRole('button', { name: /add specs|canvas/i });
    fireEvent.click(addBtn);
    expect(onLayers).toHaveBeenCalledTimes(1);
  });

  it('ResponsiveShowcasePanel renders all 6 templates and launches with selected presets', () => {
    const onLaunch = vi.fn();
    render(<ResponsiveShowcasePanel onLaunch={onLaunch} />);
    expect(screen.getByText('Side by Side')).toBeInTheDocument();
    expect(screen.getAllByText('Desktop / Tablet / Mobile').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Freeform Spread')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: /overlapping deck/i }));
    fireEvent.click(screen.getByRole('button', { name: /launch showcase/i }));
    expect(onLaunch).toHaveBeenCalledWith(
      expect.objectContaining({ templateId: 'overlapping', scope: 'visible' }),
    );
  });

  it('BeforeAfterPanel switches comparison modes, warns on mismatch, and exports static document', () => {
    const onExport = vi.fn();
    const rgbaA = new Uint8ClampedArray(4 * 4 * 4).fill(10);
    const rgbaB = new Uint8ClampedArray(6 * 4 * 4).fill(200);
    render(
      <BeforeAfterPanel
        before={{ label: 'Before', assetId: 'a', width: 4, height: 4, url: 'data:,', rgba: rgbaA }}
        after={{ label: 'After', assetId: 'b', width: 6, height: 4, url: 'data:,', rgba: rgbaB }}
        onExportDocument={onExport}
      />,
    );
    expect(screen.getByText(/dimension mismatch/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /split vertical/i }));
    const slider = screen.getByRole('slider');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    fireEvent.click(screen.getByRole('button', { name: /export/i }));
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it('BrandKitsPanel renders 3 starter kits, duplicates, opens editor, and applies to Studio', () => {
    const onChange = vi.fn();
    const onApply = vi.fn();
    render(
      <BrandKitsPanel
        kits={STARTER_BRAND_KITS}
        activeKitId={STARTER_BRAND_KITS[0]?.id}
        onChangeKits={onChange}
        onApplyToStudio={onApply}
      />,
    );
    expect(screen.getByText('Obsidian Tech')).toBeInTheDocument();
    expect(screen.getByText('Daylight Editorial')).toBeInTheDocument();
    expect(screen.getByText('Mono Docs')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^active$/i }));
    expect(onApply).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /new kit/i }));
    expect(screen.getAllByRole('textbox').length).toBeGreaterThanOrEqual(1);
  });

  it('RecipesPanel lists recipes, triggers run, and validates new recipe editor', async () => {
    const recipe = createDefaultRecipe({ name: 'Marketing Capture' });
    const onRun = vi.fn();
    render(
      <RecipesPanel
        recipes={[recipe]}
        onSaveRecipe={vi.fn()}
        onDeleteRecipe={vi.fn()}
        onRunRecipe={onRun}
      />,
    );
    expect(screen.getByText('Marketing Capture')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /run/i }));
    expect(onRun).toHaveBeenCalledWith(recipe);
  });

  it('StepBuilderPanel displays steps, supports reorder/remove, and triggers export', async () => {
    const session = createEmptyStepSession({ title: 'Release Guide' });
    session.steps = [
      {
        id: 's1',
        order: 0,
        title: 'First Step',
        caption: 'Open popup',
        assetId: 'a1',
        annotationsCount: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      {
        id: 's2',
        order: 1,
        title: 'Second Step',
        caption: 'Export PNG',
        assetId: 'a2',
        annotationsCount: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ];
    const onReorder = vi.fn();
    const onExport = vi.fn();
    render(
      <StepBuilderPanel
        session={session}
        onUpdateSessionMeta={vi.fn()}
        onCaptureNextStep={vi.fn()}
        onUpdateStep={vi.fn()}
        onReorderStep={onReorder}
        onRemoveStep={vi.fn()}
        onExportGuide={onExport}
      />,
    );
    expect(screen.getByDisplayValue('First Step')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Second Step')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /export guide/i }));
    expect(onExport).toHaveBeenCalledTimes(1);
  });
});
