import { PSNAP_ERROR_CODES, PSnapError } from '@/shared/errors';

export type RestrictedUrlReason =
  | 'empty'
  | 'chrome-internal'
  | 'chrome-extension'
  | 'edge-internal'
  | 'browser-internal'
  | 'chrome-web-store'
  | 'devtools'
  | 'view-source'
  | 'pdf-viewer'
  | 'file-permission-required';

export interface RestrictedUrlCheck {
  restricted: boolean;
  reason?: RestrictedUrlReason;
  message?: string;
  suggestion?: string;
  allowsVisibleCaptureOnly?: boolean;
}

const CHROME_STORE_HOSTS = new Set(['chromewebstore.google.com', 'chrome.google.com']);

const BLOCKED_SCHEMES: ReadonlyArray<{
  prefix: string;
  reason: RestrictedUrlReason;
  label: string;
}> = [
  { prefix: 'chrome://', reason: 'chrome-internal', label: 'Chrome internal pages' },
  { prefix: 'chrome-extension://', reason: 'chrome-extension', label: 'other extension pages' },
  { prefix: 'edge://', reason: 'edge-internal', label: 'Edge internal pages' },
  { prefix: 'brave://', reason: 'browser-internal', label: 'browser internal pages' },
  { prefix: 'opera://', reason: 'browser-internal', label: 'browser internal pages' },
  { prefix: 'vivaldi://', reason: 'browser-internal', label: 'browser internal pages' },
  { prefix: 'arc://', reason: 'browser-internal', label: 'browser internal pages' },
  { prefix: 'about:', reason: 'browser-internal', label: 'about: system pages' },
  { prefix: 'devtools://', reason: 'devtools', label: 'DevTools windows' },
  { prefix: 'view-source:', reason: 'view-source', label: 'view-source pages' },
];

export function checkRestrictedUrl(url: string | undefined): RestrictedUrlCheck {
  const trimmed = (url ?? '').trim();
  if (!trimmed) {
    return {
      restricted: true,
      reason: 'empty',
      message: 'This tab does not expose a capturable URL.',
      suggestion: 'Switch to a standard http:// or https:// webpage and try again.',
    };
  }

  const lower = trimmed.toLowerCase();

  for (const scheme of BLOCKED_SCHEMES) {
    if (lower.startsWith(scheme.prefix)) {
      return {
        restricted: true,
        reason: scheme.reason,
        message: `Browser security blocks capture and scripting on ${scheme.label}.`,
        suggestion: 'Open a regular http:// or https:// webpage to use P-Snap capture tools.',
      };
    }
  }

  let parsed: URL | null = null;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      restricted: true,
      reason: 'browser-internal',
      message: 'This page URL cannot be inspected by P-Snap.',
      suggestion: 'Switch to a standard http:// or https:// webpage.',
    };
  }

  if (
    CHROME_STORE_HOSTS.has(parsed.hostname) &&
    (parsed.hostname === 'chromewebstore.google.com' || parsed.pathname.startsWith('/webstore'))
  ) {
    return {
      restricted: true,
      reason: 'chrome-web-store',
      message: 'Chrome blocks extensions from capturing or scripting Chrome Web Store pages.',
      suggestion: 'Open a non-store webpage to capture with P-Snap.',
    };
  }

  if (parsed.protocol === 'file:') {
    return {
      restricted: true,
      reason: 'file-permission-required',
      message: 'Local file:// capture requires enabling "Allow access to file URLs" in Chrome.',
      suggestion:
        'Open chrome://extensions, select P-Snap Details, enable "Allow access to file URLs", then retry.',
      allowsVisibleCaptureOnly: false,
    };
  }

  if (
    parsed.pathname.toLowerCase().endsWith('.pdf') ||
    parsed.protocol === 'chrome-pdf:' ||
    lower.includes('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai')
  ) {
    return {
      restricted: true,
      reason: 'pdf-viewer',
      message: 'Chrome’s built-in PDF viewer blocks overlay and full-page DOM scrolling scripts.',
      suggestion:
        'Use Visible Viewport capture for the current PDF view, or download the PDF directly.',
      allowsVisibleCaptureOnly: true,
    };
  }

  return { restricted: false };
}

export function assertCapturableUrl(
  url: string | undefined,
  options: { allowVisibleOnlyPdf?: boolean } = {},
): void {
  const result = checkRestrictedUrl(url);
  if (!result.restricted) return;
  if (options.allowVisibleOnlyPdf && result.allowsVisibleCaptureOnly) return;
  const details = result.suggestion ? ` ${result.suggestion}` : '';
  throw new PSnapError({
    code: PSNAP_ERROR_CODES.RESTRICTED_PAGE,
    message: `${result.message ?? 'Restricted URL cannot be captured.'}${details}`,
    recoverable: false,
  });
}
