import type { CleanupManager } from '../cleanup/CleanupManager';
import {
  buildUniqueSelector,
  formatElementLabel,
  isCrossOriginIframe,
  isOverlayNode,
  parsePxValue,
} from './domUtils';
import type { Rect } from './geometry';
import {
  applyOverlayRect,
  createHintBarWithCancel,
  positionFloatingLabel,
  SessionBackedOverlay,
} from './OverlaySession';
import { SHARED_OVERLAY_BASE_CSS } from './overlayStyles';
import { OVERLAY_ICONS } from './svgIcons';

export interface BoxSides {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface CornerRadii {
  readonly topLeft: number;
  readonly topRight: number;
  readonly bottomRight: number;
  readonly bottomLeft: number;
}

export interface ElementStyleSpec {
  readonly tagName: string;
  readonly selector: string;
  readonly label: string;
  readonly rect: Rect;
  readonly width: number;
  readonly height: number;
  readonly padding: BoxSides;
  readonly margin: BoxSides;
  readonly borderWidth: BoxSides;
  readonly borderColor: string;
  readonly borderRadius: string;
  readonly borderRadii: CornerRadii;
  readonly fontFamily: string;
  readonly fontSize: string;
  readonly fontSizePx: number;
  readonly fontWeight: string;
  readonly lineHeight: string;
  readonly lineHeightPx: number | 'normal';
  readonly letterSpacing: number;
  readonly color: string;
  readonly backgroundColor: string;
  readonly isCrossOriginIframe: boolean;
}

export interface ElementPickResult {
  readonly selector: string;
  readonly label: string;
  readonly rect: Rect;
  readonly cssDimensions: { width: number; height: number };
  readonly pixelDimensions: { width: number; height: number };
  readonly devicePixelRatio: number;
  readonly isCrossOriginIframe: boolean;
  readonly fallbackRecommended: 'none' | 'region';
  readonly styles: ElementStyleSpec;
}

export interface ElementPickerOptions {
  readonly cleanup?: CleanupManager;
  readonly signal?: AbortSignal;
  readonly scrollIntoViewOnPick?: boolean;
}

const PICKER_STYLES = `${SHARED_OVERLAY_BASE_CSS}
.box-margin {
  position: fixed;
  pointer-events: none;
  background: rgba(251, 191, 36, 0.14);
  border: 1px dashed rgba(251, 191, 36, 0.55);
}
.box-padding {
  position: fixed;
  pointer-events: none;
  border: 1px solid #B9A6FF;
  background: rgba(185, 166, 255, 0.14);
  box-shadow: 0 0 0 1px rgba(5, 5, 7, 0.65), 0 0 14px rgba(185, 166, 255, 0.25);
}
.box-content { position: fixed; pointer-events: none; background: rgba(185, 166, 255, 0.08); }
.tooltip {
  position: fixed;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 420px;
  padding: 5px 10px;
  border-radius: 7px;
  background: rgba(12, 12, 17, 0.96);
  border: 1px solid rgba(185, 166, 255, 0.4);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.55);
  color: #F4F4F8;
  font-size: 11.5px;
  pointer-events: none;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tag { color: #EFE6FF; font-weight: 600; }
.dims { color: #C6C6D6; font-variant-numeric: tabular-nums; }
.warn { color: #FBBF24; display: inline-flex; align-items: center; gap: 4px; font-weight: 600; }
`;

function resolveEffectiveBackground(el: Element): string {
  let current: Element | null = el;
  while (current) {
    const bg = window.getComputedStyle(current).backgroundColor;
    if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') return bg;
    current = current.parentElement;
  }
  return 'rgb(255, 255, 255)';
}

/**
 * Extracts computed box model, typography, and color specs compatible with Developer Lens.
 */
export function extractElementStyles(el: Element): ElementStyleSpec {
  const computed = window.getComputedStyle(el);
  const rawRect = el.getBoundingClientRect();
  const rect: Rect = {
    x: Math.round(rawRect.left * 100) / 100,
    y: Math.round(rawRect.top * 100) / 100,
    width: Math.round(rawRect.width * 100) / 100,
    height: Math.round(rawRect.height * 100) / 100,
  };
  return {
    tagName: el.tagName.toLowerCase(),
    selector: buildUniqueSelector(el),
    label: formatElementLabel(el),
    rect,
    width: rect.width,
    height: rect.height,
    padding: {
      top: parsePxValue(computed.paddingTop),
      right: parsePxValue(computed.paddingRight),
      bottom: parsePxValue(computed.paddingBottom),
      left: parsePxValue(computed.paddingLeft),
    },
    margin: {
      top: parsePxValue(computed.marginTop),
      right: parsePxValue(computed.marginRight),
      bottom: parsePxValue(computed.marginBottom),
      left: parsePxValue(computed.marginLeft),
    },
    borderWidth: {
      top: parsePxValue(computed.borderTopWidth),
      right: parsePxValue(computed.borderRightWidth),
      bottom: parsePxValue(computed.borderBottomWidth),
      left: parsePxValue(computed.borderLeftWidth),
    },
    borderColor: computed.borderTopColor || computed.borderColor || 'transparent',
    borderRadius: computed.borderRadius || '0px',
    borderRadii: {
      topLeft: parsePxValue(computed.borderTopLeftRadius),
      topRight: parsePxValue(computed.borderTopRightRadius),
      bottomRight: parsePxValue(computed.borderBottomRightRadius),
      bottomLeft: parsePxValue(computed.borderBottomLeftRadius),
    },
    fontFamily: computed.fontFamily,
    fontSize: computed.fontSize,
    fontSizePx: parsePxValue(computed.fontSize),
    fontWeight: computed.fontWeight,
    lineHeight: computed.lineHeight,
    lineHeightPx: computed.lineHeight === 'normal' ? 'normal' : parsePxValue(computed.lineHeight),
    letterSpacing: computed.letterSpacing === 'normal' ? 0 : parsePxValue(computed.letterSpacing),
    color: computed.color,
    backgroundColor: resolveEffectiveBackground(el),
    isCrossOriginIframe: isCrossOriginIframe(el),
  };
}

function findFirstVisibleChild(el: Element): Element | null {
  for (const child of Array.from(el.children)) {
    if (isOverlayNode(child)) continue;
    const rect = child.getBoundingClientRect();
    if (rect.width >= 2 && rect.height >= 2) return child;
  }
  return null;
}

export class ElementPicker extends SessionBackedOverlay<ElementPickResult> {
  private marginBox: HTMLDivElement | null = null;
  private paddingBox: HTMLDivElement | null = null;
  private contentBox: HTMLDivElement | null = null;
  private tooltipEl: HTMLDivElement | null = null;
  private currentEl: Element | null = null;
  private scrollIntoViewOnPick = true;

  private readonly onMoveBound = (e: MouseEvent) => this.handleMove(e);
  private readonly onClickBound = (e: MouseEvent) => this.handleClick(e);
  private readonly onKeyDownBound = (e: KeyboardEvent) => this.handleKeyDown(e);
  private readonly onWheelBound = (e: WheelEvent) => this.handleWheel(e);

  async pick(options: ElementPickerOptions = {}): Promise<ElementPickResult | null> {
    if (options.signal?.aborted) return null;
    this.scrollIntoViewOnPick = options.scrollIntoViewOnPick ?? true;

    const { shadow } = this.session.mount({
      id: 'element-picker',
      styles: PICKER_STYLES,
      cleanup: options.cleanup,
      cleanupLabel: 'remove-element-picker',
      pointerEventsNone: true,
      onTeardown: () => this.unbindListeners(),
    });

    this.marginBox = document.createElement('div');
    this.marginBox.className = 'box-margin';
    this.paddingBox = document.createElement('div');
    this.paddingBox.className = 'box-padding';
    this.contentBox = document.createElement('div');
    this.contentBox.className = 'box-content';
    this.tooltipEl = document.createElement('div');
    this.tooltipEl.className = 'tooltip';

    const hint = createHintBarWithCancel(
      '',
      'Click element · Up/Down or Wheel for parent/child · Enter confirm',
      () => this.cancel(),
    );
    shadow.append(this.marginBox, this.paddingBox, this.contentBox, this.tooltipEl, hint);

    document.addEventListener('mousemove', this.onMoveBound, true);
    document.addEventListener('click', this.onClickBound, true);
    document.addEventListener('keydown', this.onKeyDownBound, true);
    document.addEventListener('wheel', this.onWheelBound, { capture: true, passive: false });
    return this.session.awaitResult(options.signal);
  }

  private unbindListeners(): void {
    document.removeEventListener('mousemove', this.onMoveBound, true);
    document.removeEventListener('click', this.onClickBound, true);
    document.removeEventListener('keydown', this.onKeyDownBound, true);
    document.removeEventListener('wheel', this.onWheelBound, true);
    this.currentEl = null;
  }

  private handleMove(e: MouseEvent): void {
    if (isOverlayNode(e.target)) return;
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    if (hit && !isOverlayNode(hit)) this.setTarget(hit);
  }

  private handleWheel(e: WheelEvent): void {
    if (!this.currentEl) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.deltaY < 0) this.stepParent();
    else if (e.deltaY > 0) this.stepChild();
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.cancel();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      this.stepParent();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      this.stepChild();
    } else if (e.key === 'Enter' && this.currentEl) {
      e.preventDefault();
      e.stopPropagation();
      this.confirmTarget(this.currentEl);
    }
  }

  private handleClick(e: MouseEvent): void {
    if (isOverlayNode(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const target = this.currentEl ?? document.elementFromPoint(e.clientX, e.clientY);
    if (target && !isOverlayNode(target)) this.confirmTarget(target);
  }

  private stepParent(): void {
    const parent = this.currentEl?.parentElement;
    if (parent && parent.tagName !== 'HTML') this.setTarget(parent);
  }

  private stepChild(): void {
    const child = this.currentEl ? findFirstVisibleChild(this.currentEl) : null;
    if (child) this.setTarget(child);
  }

  private setTarget(el: Element): void {
    this.currentEl = el;
    const spec = extractElementStyles(el);
    const r = spec.rect;
    applyOverlayRect(
      this.marginBox,
      r.x - spec.margin.left,
      r.y - spec.margin.top,
      r.width + spec.margin.left + spec.margin.right,
      r.height + spec.margin.top + spec.margin.bottom,
    );
    applyOverlayRect(this.paddingBox, r.x, r.y, r.width, r.height);
    const cw = Math.max(
      0,
      r.width -
        spec.padding.left -
        spec.padding.right -
        spec.borderWidth.left -
        spec.borderWidth.right,
    );
    const ch = Math.max(
      0,
      r.height -
        spec.padding.top -
        spec.padding.bottom -
        spec.borderWidth.top -
        spec.borderWidth.bottom,
    );
    applyOverlayRect(
      this.contentBox,
      r.x + spec.padding.left + spec.borderWidth.left,
      r.y + spec.padding.top + spec.borderWidth.top,
      cw,
      ch,
    );

    if (this.tooltipEl) {
      const dpr = window.devicePixelRatio || 1;
      this.tooltipEl.textContent = '';
      const tagSpan = document.createElement('span');
      tagSpan.className = 'tag';
      tagSpan.textContent = spec.label;
      const dimsSpan = document.createElement('span');
      dimsSpan.className = 'dims';
      dimsSpan.textContent = `${Math.round(r.width)}×${Math.round(r.height)} (${Math.round(r.width * dpr)}×${Math.round(r.height * dpr)}px)`;
      this.tooltipEl.append(tagSpan, dimsSpan);
      if (spec.isCrossOriginIframe) {
        const warnSpan = document.createElement('span');
        warnSpan.className = 'warn';
        warnSpan.innerHTML = OVERLAY_ICONS.warning;
        warnSpan.append(document.createTextNode('Cross-origin frame · Region fallback'));
        this.tooltipEl.appendChild(warnSpan);
      }
      positionFloatingLabel(this.tooltipEl, r, 360);
    }
  }

  private confirmTarget(el: Element): void {
    const crossOrigin = isCrossOriginIframe(el);
    if (this.scrollIntoViewOnPick && !crossOrigin) {
      el.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        behavior: 'instant' as ScrollBehavior,
      });
    }
    const styles = extractElementStyles(el);
    const dpr = window.devicePixelRatio || 1;
    this.session.finish({
      selector: styles.selector,
      label: styles.label,
      rect: styles.rect,
      cssDimensions: {
        width: Math.round(styles.rect.width),
        height: Math.round(styles.rect.height),
      },
      pixelDimensions: {
        width: Math.round(styles.rect.width * dpr),
        height: Math.round(styles.rect.height * dpr),
      },
      devicePixelRatio: dpr,
      isCrossOriginIframe: crossOrigin,
      fallbackRecommended: crossOrigin ? 'region' : 'none',
      styles,
    });
  }
}
