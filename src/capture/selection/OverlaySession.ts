import type { CleanupManager } from '../cleanup/CleanupManager';
import {
  applyShadowStyles,
  createOverlayHost,
  hideHostForCapture,
  restoreHostAfterCapture,
} from './domUtils';
import type { Rect } from './geometry';
import { OVERLAY_ICONS } from './svgIcons';

export interface OverlaySessionOptions {
  readonly id: string;
  readonly styles: string;
  readonly cleanup?: CleanupManager;
  readonly cleanupLabel: string;
  readonly signal?: AbortSignal;
  readonly pointerEventsNone?: boolean;
  readonly onTeardown?: () => void;
}

/**
 * Shared lifecycle controller for Shadow DOM capture overlays.
 * Centralizes host mounting, AbortSignal wiring, cleanup registration,
 * promise resolution, and zero-bleed hide/restore for captures.
 */
export class OverlaySession<TResult> {
  host: HTMLDivElement | null = null;
  shadow: ShadowRoot | null = null;
  private unregisterHost: (() => void) | null = null;
  private resolver: ((value: TResult | null) => void) | null = null;
  private signal: AbortSignal | undefined;
  private abortHandler: (() => void) | null = null;
  private onTeardown: (() => void) | undefined;

  mount(options: OverlaySessionOptions): { host: HTMLDivElement; shadow: ShadowRoot } {
    this.destroy();
    const { host, shadow } = createOverlayHost(options.id);
    if (options.pointerEventsNone) {
      host.style.setProperty('pointer-events', 'none', 'important');
    }
    applyShadowStyles(shadow, options.styles);

    this.host = host;
    this.shadow = shadow;
    this.onTeardown = options.onTeardown;
    if (options.cleanup) {
      this.unregisterHost = options.cleanup.registerHost(host, options.cleanupLabel);
    }
    return { host, shadow };
  }

  awaitResult(signal?: AbortSignal, onCancel?: () => void): Promise<TResult | null> {
    return new Promise<TResult | null>((resolve) => {
      this.resolver = resolve;
      this.signal = signal;
      if (signal) {
        this.abortHandler = onCancel ?? (() => this.cancel());
        signal.addEventListener('abort', this.abortHandler, { once: true });
      }
    });
  }

  async hideForCapture(): Promise<void> {
    await hideHostForCapture(this.host);
  }

  restoreAfterCapture(): void {
    restoreHostAfterCapture(this.host);
  }

  finish(value: TResult): void {
    const resolve = this.resolver;
    this.resolver = null;
    this.destroy();
    resolve?.(value);
  }

  cancel(): void {
    const resolve = this.resolver;
    this.resolver = null;
    this.destroy();
    resolve?.(null);
  }

  destroy(): void {
    this.onTeardown?.();
    this.onTeardown = undefined;
    if (this.signal && this.abortHandler) {
      this.signal.removeEventListener('abort', this.abortHandler);
    }
    this.signal = undefined;
    this.abortHandler = null;
    this.unregisterHost?.();
    this.unregisterHost = null;
    if (this.host?.isConnected) {
      this.host.remove();
    }
    this.host = null;
    this.shadow = null;
  }
}

/**
 * Base class exposing capture-safe hide/restore/cancel/destroy lifecycle methods
 * directly from an owned `OverlaySession`.
 */
export class SessionBackedOverlay<TResult> {
  protected readonly session = new OverlaySession<TResult>();

  async hideForCapture(): Promise<void> {
    await this.session.hideForCapture();
  }

  restoreAfterCapture(): void {
    this.session.restoreAfterCapture();
  }

  cancel(): void {
    this.session.cancel();
  }

  destroy(): void {
    this.session.destroy();
  }
}

export function applyOverlayRect(
  el: HTMLElement | null,
  left: number,
  top: number,
  width: number,
  height: number,
): void {
  if (!el) return;
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  el.style.width = `${width}px`;
  el.style.height = `${height}px`;
}

export function positionFloatingLabel(
  el: HTMLElement | null,
  anchor: Rect,
  maxWidth: number,
): void {
  if (!el) return;
  const top = anchor.y > 42 ? anchor.y - 34 : Math.min(window.innerHeight - 36, anchor.y + 8);
  const left = Math.max(8, Math.min(window.innerWidth - maxWidth, anchor.x));
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}

export function createHintBarWithCancel(
  iconHtml: string,
  text: string,
  onCancel: () => void,
): HTMLDivElement {
  const hint = document.createElement('div');
  hint.className = 'hint';
  if (iconHtml) {
    hint.innerHTML = iconHtml;
  }
  const span = document.createElement('span');
  span.textContent = text;
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'cancel-btn';
  cancelBtn.innerHTML = `${OVERLAY_ICONS.close}<span>Cancel</span>`;
  cancelBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    onCancel();
  });
  hint.append(span, cancelBtn);
  return hint;
}
