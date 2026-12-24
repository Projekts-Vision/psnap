import type { CleanupManager } from '../cleanup/CleanupManager';
import { applyShadowStyles, PSNAP_OVERLAY_ATTR, waitAnimationFrames } from './domUtils';

export interface CountdownOptions {
  readonly durationMs: number;
  readonly signal?: AbortSignal;
  readonly cleanup?: CleanupManager;
  readonly label?: string;
}

export interface CountdownResult {
  readonly completed: boolean;
  readonly cancelled: boolean;
  readonly elapsedMs: number;
}

const RING_RADIUS = 16;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const COUNTDOWN_STYLES = `
:host {
  all: initial !important;
  position: fixed !important;
  inset: 0 !important;
  z-index: 2147483647 !important;
  pointer-events: none !important;
  font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
}
.hud {
  position: fixed;
  right: 20px;
  bottom: 20px;
  display: inline-flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  border-radius: 999px;
  background: rgba(12, 12, 17, 0.94);
  border: 1px solid rgba(185, 166, 255, 0.42);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.48), 0 0 0 1px rgba(5, 5, 7, 0.7);
  color: #F4F4F8;
  pointer-events: none;
  user-select: none;
}
.ring {
  position: relative;
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
}
.ring svg {
  transform: rotate(-90deg);
}
.ring-track {
  stroke: rgba(255, 255, 255, 0.14);
}
.ring-progress {
  stroke: #B9A6FF;
  transition: stroke-dashoffset 120ms linear;
}
.seconds {
  position: absolute;
  font-size: 15px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: #F4F4F8;
}
.copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.title {
  font-size: 12.5px;
  font-weight: 600;
  color: #F4F4F8;
  line-height: 1.25;
}
.hint {
  font-size: 11px;
  color: #9A9AAE;
  line-height: 1.2;
}
@media (prefers-reduced-motion: reduce) {
  .ring-progress {
    transition: none;
  }
}
`;

/**
 * Non-interactive countdown overlay allowing normal page hover/menu/dialog
 * interaction (`pointer-events: none`). Removes host completely and yields
 * two animation frames before resolving so zero HUD pixels enter capture.
 */
export async function runCountdownHud(options: CountdownOptions): Promise<CountdownResult> {
  const durationMs = Math.max(0, Math.round(options.durationMs));
  if (durationMs === 0) {
    return { completed: true, cancelled: false, elapsedMs: 0 };
  }

  if (options.signal?.aborted) {
    return { completed: false, cancelled: true, elapsedMs: 0 };
  }

  const host = document.createElement('div');
  host.setAttribute(PSNAP_OVERLAY_ATTR, 'countdown');
  host.style.cssText =
    'all:initial !important;position:fixed !important;inset:0 !important;z-index:2147483647 !important;pointer-events:none !important;';

  const shadow = host.attachShadow({ mode: 'open' });
  applyShadowStyles(shadow, COUNTDOWN_STYLES);

  const hud = document.createElement('div');
  hud.className = 'hud';
  hud.setAttribute('role', 'status');
  hud.setAttribute('aria-live', 'polite');

  const ring = document.createElement('div');
  ring.className = 'ring';
  ring.innerHTML = `<svg width="38" height="38" viewBox="0 0 38 38" aria-hidden="true">
    <circle class="ring-track" cx="19" cy="19" r="${RING_RADIUS}" fill="none" stroke-width="3"></circle>
    <circle class="ring-progress" cx="19" cy="19" r="${RING_RADIUS}" fill="none" stroke-width="3"
      stroke-dasharray="${RING_CIRCUMFERENCE.toFixed(2)}" stroke-dashoffset="0"></circle>
  </svg>`;

  const secondsEl = document.createElement('span');
  secondsEl.className = 'seconds';
  secondsEl.textContent = String(Math.ceil(durationMs / 1000));
  ring.appendChild(secondsEl);

  const copy = document.createElement('div');
  copy.className = 'copy';

  const title = document.createElement('span');
  title.className = 'title';
  title.textContent = options.label ?? 'Capturing soon';

  const hint = document.createElement('span');
  hint.className = 'hint';
  hint.textContent = 'Interact normally · Esc cancels';

  copy.append(title, hint);
  hud.append(ring, copy);
  shadow.append(hud);
  (document.documentElement ?? document.body).appendChild(host);

  const progressCircle = shadow.querySelector<SVGCircleElement>('.ring-progress');
  const unregisterHost = options.cleanup?.registerHost(host, 'remove-countdown-hud');

  const startedAt = performance.now();

  return new Promise<CountdownResult>((resolve) => {
    let settled = false;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    const finish = (cancelled: boolean): void => {
      if (settled) return;
      settled = true;
      if (intervalId !== null) clearInterval(intervalId);
      window.removeEventListener('keydown', onKeyDown, true);
      options.signal?.removeEventListener('abort', onAbort);
      unregisterHost?.();
      if (host.isConnected) host.remove();

      const elapsedMs = Math.max(0, Math.round(performance.now() - startedAt));
      void waitAnimationFrames(2).then(() => {
        resolve({
          completed: !cancelled,
          cancelled,
          elapsedMs,
        });
      });
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        finish(true);
      }
    };

    const onAbort = (): void => finish(true);

    const updateTick = (): void => {
      const elapsed = performance.now() - startedAt;
      const remaining = Math.max(0, durationMs - elapsed);
      const sec = Math.ceil(remaining / 1000);
      secondsEl.textContent = String(sec);

      if (progressCircle) {
        const fraction = 1 - remaining / durationMs;
        progressCircle.style.strokeDashoffset = (RING_CIRCUMFERENCE * fraction).toFixed(2);
      }

      if (remaining <= 0) {
        finish(false);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    options.signal?.addEventListener('abort', onAbort, { once: true });
    updateTick();
    intervalId = setInterval(updateTick, 80);
  });
}
