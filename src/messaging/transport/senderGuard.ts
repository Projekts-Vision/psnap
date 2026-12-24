import type { MessageSenderRole } from '@/messaging/contracts';
import { PSNAP_ERROR_CODES, PSnapError } from '@/shared';
import { toUnauthorizedSenderError } from './errorSerializer';

export type SenderContextKind = MessageSenderRole | 'unknown';

export interface VerifiedSender {
  kind: SenderContextKind;
  extensionId: string;
  tabId?: number;
  frameId?: number;
  url?: string;
}

export interface SenderVerificationPolicy {
  allowedKinds?: readonly SenderContextKind[];
  requireTopFrame?: boolean;
  expectedTabId?: number;
  runtimeId?: string;
}

function getRuntimeId(override?: string): string {
  if (override) return override;
  if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
    return chrome.runtime.id;
  }
  return '';
}

function classifyExtensionPage(url: string | undefined, extensionId: string): SenderContextKind {
  if (!url) return 'background';
  const prefix = `chrome-extension://${extensionId}/`;
  if (!url.startsWith(prefix)) return 'unknown';
  const path = url.slice(prefix.length).split(/[?#]/)[0]?.toLowerCase() ?? '';
  if (path === 'background.js' || path === 'service-worker.js' || path.startsWith('background/')) {
    return 'background';
  }
  if (path === 'popup.html' || path.startsWith('popup/')) return 'popup';
  if (path === 'studio.html' || path.startsWith('studio/')) return 'studio';
  if (path === 'library.html' || path.startsWith('library/')) return 'library';
  if (path === 'options.html' || path.startsWith('options/')) return 'options';
  if (path === 'offscreen.html' || path.startsWith('offscreen/')) return 'offscreen';
  return 'unknown';
}

export function verifyMessageSender(
  sender: chrome.runtime.MessageSender | undefined,
  policy: SenderVerificationPolicy = {},
): VerifiedSender {
  const runtimeId = getRuntimeId(policy.runtimeId);
  if (!sender || !runtimeId || sender.id !== runtimeId) {
    throw toUnauthorizedSenderError('Message rejected: sender does not belong to P-Snap.');
  }

  const extensionPrefix = `chrome-extension://${runtimeId}/`;
  const senderUrl = sender.url ?? sender.tab?.url;
  const isExtensionContext =
    typeof sender.url === 'string'
      ? sender.url.startsWith(extensionPrefix)
      : sender.tab === undefined;

  let kind: SenderContextKind;
  if (isExtensionContext) {
    kind = classifyExtensionPage(sender.url, runtimeId);
  } else if (typeof sender.tab?.id === 'number') {
    kind = 'content';
  } else {
    kind = 'unknown';
  }

  if (kind === 'unknown') {
    throw toUnauthorizedSenderError('Message rejected: unrecognized sender context.');
  }

  if (policy.allowedKinds && !policy.allowedKinds.includes(kind)) {
    throw toUnauthorizedSenderError(`Message rejected: sender context "${kind}" is not permitted.`);
  }

  if (policy.requireTopFrame && kind === 'content' && (sender.frameId ?? 0) !== 0) {
    throw toUnauthorizedSenderError('Message rejected: sub-frame senders are not allowed.');
  }

  const tabId = typeof sender.tab?.id === 'number' ? sender.tab.id : undefined;
  if (policy.expectedTabId !== undefined && tabId !== policy.expectedTabId) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.UNAUTHORIZED_SENDER,
      message: 'Message rejected: tab ownership mismatch.',
      recoverable: false,
    });
  }

  return {
    kind,
    extensionId: runtimeId,
    tabId,
    frameId: sender.frameId,
    url: senderUrl,
  };
}

export const EXTENSION_UI_SENDERS: readonly SenderContextKind[] = [
  'popup',
  'studio',
  'library',
  'options',
];

export const TRUSTED_EXTENSION_SENDERS: readonly SenderContextKind[] = [
  'popup',
  'studio',
  'library',
  'options',
  'offscreen',
  'background',
];
