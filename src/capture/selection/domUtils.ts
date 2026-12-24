export const PSNAP_OVERLAY_ATTR = 'data-psnap-overlay';

export async function waitAnimationFrames(count = 2): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    await new Promise<void>((resolve) => {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => resolve());
      } else {
        setTimeout(resolve, 16);
      }
    });
  }
}

export function isOverlayNode(target: EventTarget | null): boolean {
  if (!(target instanceof Node)) return false;
  let current: Node | null = target;
  while (current) {
    if (current instanceof Element && current.hasAttribute(PSNAP_OVERLAY_ATTR)) {
      return true;
    }
    if (current instanceof ShadowRoot) {
      current = current.host;
    } else {
      current = current.parentNode;
    }
  }
  return false;
}

export function applyShadowStyles(shadow: ShadowRoot, css: string): void {
  if (
    typeof CSSStyleSheet === 'function' &&
    'adoptedStyleSheets' in shadow &&
    typeof CSSStyleSheet.prototype.replaceSync === 'function'
  ) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      shadow.adoptedStyleSheets = [sheet];
      return;
    } catch {
      // Fall back to inline <style> on environments without constructable stylesheets.
    }
  }
  const style = document.createElement('style');
  style.textContent = css;
  shadow.appendChild(style);
}

export function createOverlayHost(id: string): { host: HTMLDivElement; shadow: ShadowRoot } {
  const host = document.createElement('div');
  host.setAttribute(PSNAP_OVERLAY_ATTR, id);
  host.style.cssText = [
    'all: initial !important',
    'position: fixed !important',
    'inset: 0 !important',
    'width: 100vw !important',
    'height: 100vh !important',
    'z-index: 2147483647 !important',
    'pointer-events: auto !important',
    'margin: 0 !important',
    'padding: 0 !important',
    'border: 0 !important',
    'background: transparent !important',
    'color-scheme: dark !important',
  ].join(';');

  const shadow = host.attachShadow({ mode: 'open' });
  const parent = document.documentElement ?? document.body;
  parent.appendChild(host);
  return { host, shadow };
}

export async function hideHostForCapture(host: HTMLElement | null): Promise<void> {
  if (!host) return;
  host.style.setProperty('display', 'none', 'important');
  host.style.setProperty('visibility', 'hidden', 'important');
  host.style.setProperty('opacity', '0', 'important');
  await waitAnimationFrames(2);
}

export function restoreHostAfterCapture(host: HTMLElement | null): void {
  if (!host) return;
  host.style.removeProperty('display');
  host.style.removeProperty('visibility');
  host.style.removeProperty('opacity');
}

export function isCrossOriginIframe(el: Element): boolean {
  if (el.tagName !== 'IFRAME') return false;
  const iframe = el as HTMLIFrameElement;
  try {
    // Accessing contentDocument throws SecurityError for cross-origin iframes (and returns null when sandboxed).
    const doc = iframe.contentDocument;
    if (!doc) return true;
    void doc.location.href;
    return false;
  } catch {
    return true;
  }
}

export function escapeCssIdentifier(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
}

export function buildUniqueSelector(el: Element): string {
  if (el.id) {
    const idSel = `#${escapeCssIdentifier(el.id)}`;
    try {
      if (document.querySelectorAll(idSel).length === 1) return idSel;
    } catch {
      // Fall through to path builder.
    }
  }

  const parts: string[] = [];
  let current: Element | null = el;
  let depth = 0;

  while (current && current.nodeType === Node.ELEMENT_NODE && depth < 8) {
    const tag = current.tagName.toLowerCase();
    if (tag === 'html' || tag === 'body') {
      parts.unshift(tag);
      break;
    }

    if (current.id) {
      parts.unshift(`#${escapeCssIdentifier(current.id)}`);
      break;
    }

    const parent: Element | null = current.parentElement;
    if (!parent) {
      parts.unshift(tag);
      break;
    }

    const sameTagSiblings = Array.from(parent.children).filter(
      (child) => child.tagName === current?.tagName,
    );
    if (sameTagSiblings.length > 1) {
      const index = sameTagSiblings.indexOf(current) + 1;
      parts.unshift(`${tag}:nth-of-type(${index})`);
    } else {
      parts.unshift(tag);
    }

    current = parent;
    depth += 1;
  }

  return parts.join(' > ');
}

export function formatElementLabel(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const idPart = el.id ? `#${el.id}` : '';
  const classNames = Array.from(el.classList)
    .filter((c) => c.length > 0 && c.length < 28)
    .slice(0, 2);
  const classPart = classNames.length > 0 ? `.${classNames.join('.')}` : '';
  return `${tag}${idPart}${classPart}`;
}

export function parsePxValue(raw: string): number {
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
}

export function collectViewportSnapTargets(limit = 60): {
  vertical: number[];
  horizontal: number[];
} {
  const vertical = new Set<number>([0, Math.round(window.innerWidth / 2), window.innerWidth]);
  const horizontal = new Set<number>([0, Math.round(window.innerHeight / 2), window.innerHeight]);

  const candidates = document.querySelectorAll(
    'header, nav, main, section, article, aside, footer, button, img, [role="main"], [role="region"]',
  );
  let added = 0;

  for (const el of Array.from(candidates)) {
    if (added >= limit) break;
    if (isOverlayNode(el)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 24 || rect.height < 16) continue;
    if (
      rect.bottom < 0 ||
      rect.top > window.innerHeight ||
      rect.right < 0 ||
      rect.left > window.innerWidth
    ) {
      continue;
    }
    vertical.add(Math.round(rect.left));
    vertical.add(Math.round(rect.right));
    horizontal.add(Math.round(rect.top));
    horizontal.add(Math.round(rect.bottom));
    added += 1;
  }

  return {
    vertical: Array.from(vertical).sort((a, b) => a - b),
    horizontal: Array.from(horizontal).sort((a, b) => a - b),
  };
}
