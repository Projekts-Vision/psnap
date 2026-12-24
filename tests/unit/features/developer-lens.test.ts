import { describe, expect, it } from 'vitest';
import {
  computeContrastRatio,
  formatBoxShorthand,
  formatCssSnippet,
  formatRadiusShorthand,
  normalizeColorToHex,
  parseColorToRgba,
} from '@/features/developer-lens/StyleSpecFormatter';
import type { ElementStyleMetrics } from '@/features/developer-lens/types';

const SAMPLE_METRICS: ElementStyleMetrics = {
  id: 'el-1',
  tagName: 'button',
  selector: '.cta-primary',
  rect: { x: 24, y: 48, width: 160, height: 44 },
  margin: { top: 8, right: 0, bottom: 8, left: 0 },
  padding: { top: 10, right: 20, bottom: 10, left: 20 },
  borderWidth: { top: 1, right: 1, bottom: 1, left: 1 },
  borderRadius: { topLeft: 8, topRight: 8, bottomRight: 8, bottomLeft: 8 },
  borderColor: 'rgba(185, 166, 255, 1)',
  fontFamily: 'Outfit, sans-serif',
  fontSize: 14,
  fontWeight: 600,
  lineHeight: 20,
  letterSpacing: 0.25,
  color: '#F4F4F8',
  backgroundColor: '#050507',
};

describe('Developer Lens — StyleSpecFormatter', () => {
  it('parses hex, rgb, rgba, and space-separated colors accurately', () => {
    expect(parseColorToRgba('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColorToRgba('#B9A6FF')).toEqual({ r: 185, g: 166, b: 255, a: 1 });
    expect(parseColorToRgba('rgba(12, 12, 17, 0.5)')).toEqual({ r: 12, g: 12, b: 17, a: 0.5 });
    expect(parseColorToRgba('rgb(244 244 248 / 50%)')).toEqual({ r: 244, g: 244, b: 248, a: 0.5 });
    expect(parseColorToRgba('transparent')).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(parseColorToRgba('not-a-color')).toBeNull();
    expect(normalizeColorToHex('rgb(185, 166, 255)')).toBe('#B9A6FF');
  });

  it('computes exact WCAG 2.2 contrast ratios and level badges', () => {
    const bw = computeContrastRatio('#000000', '#FFFFFF');
    expect(bw.ratio).toBe(21);
    expect(bw.passesAAA).toBe(true);
    expect(bw.level).toBe('AAA');

    // Obsidian (#050507) with Pearl (#F4F4F8) must easily pass AAA
    const pearlOnObsidian = computeContrastRatio('#F4F4F8', '#050507');
    expect(pearlOnObsidian.ratio).toBeGreaterThan(18);
    expect(pearlOnObsidian.passesAA).toBe(true);

    // Same color fails completely (1:1)
    const same = computeContrastRatio('#777777', '#777777');
    expect(same.ratio).toBe(1);
    expect(same.passesAALarge).toBe(false);
    expect(same.level).toBe('Fail');

    // Large-text AA range (3.0 - 4.49): #767676 on #FFFFFF is ~4.54 (AA), #949494 on #FFFFFF is ~3.03 (AA Large)
    const largeOnly = computeContrastRatio('#949494', '#FFFFFF');
    expect(largeOnly.passesAALarge).toBe(true);
    expect(largeOnly.passesAA).toBe(false);
    expect(largeOnly.level).toBe('AA Large');

    // Semi-transparent foreground composited over background
    const semi = computeContrastRatio('rgba(0,0,0,0.5)', '#FFFFFF');
    expect(semi.ratio).toBeGreaterThan(3.5);
    expect(semi.ratio).toBeLessThan(6);
  });

  it('formats CSS box and radius shorthands cleanly', () => {
    expect(formatBoxShorthand({ top: 12, right: 12, bottom: 12, left: 12 })).toBe('12px');
    expect(formatBoxShorthand({ top: 10, right: 20, bottom: 10, left: 20 })).toBe('10px 20px');
    expect(formatBoxShorthand({ top: 4, right: 8, bottom: 12, left: 8 })).toBe('4px 8px 12px');
    expect(formatBoxShorthand({ top: 1, right: 2, bottom: 3, left: 4 })).toBe('1px 2px 3px 4px');
    expect(formatRadiusShorthand({ topLeft: 8, topRight: 8, bottomRight: 8, bottomLeft: 8 })).toBe(
      '8px',
    );
    expect(formatRadiusShorthand({ topLeft: 4, topRight: 8, bottomRight: 4, bottomLeft: 8 })).toBe(
      '4px 8px',
    );
  });

  it('formats full and selectively filtered CSS snippets with contrast comment', () => {
    const full = formatCssSnippet(SAMPLE_METRICS);
    expect(full).toContain('width: 160px;');
    expect(full).toContain('height: 44px;');
    expect(full).toContain('padding: 10px 20px;');
    expect(full).toContain('margin: 8px 0px;');
    expect(full).toContain('border-width: 1px;');
    expect(full).toContain('border-color: #B9A6FF;');
    expect(full).toContain('border-radius: 8px;');
    expect(full).toContain('font-family: Outfit, sans-serif;');
    expect(full).toContain('letter-spacing: 0.25px;');
    expect(full).toContain('color: #F4F4F8;');
    expect(full).toContain('background-color: #050507;');
    expect(full).toContain('/* Contrast:');

    const typographyOnly = formatCssSnippet(SAMPLE_METRICS, {
      dimensions: false,
      spacing: false,
      border: false,
      typography: true,
      colors: false,
      contrast: false,
    });
    expect(typographyOnly).toContain('font-size: 14px;');
    expect(typographyOnly).not.toContain('width:');
    expect(typographyOnly).not.toContain('color:');
    expect(typographyOnly).not.toContain('Contrast:');
  });
});
