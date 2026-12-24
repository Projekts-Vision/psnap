import type { z } from 'zod';
import { PROTOCOL_VERSION } from '@/messaging/contracts';
import { createId, PSNAP_ERROR_CODES, PSnapError, type SerializedError } from '@/shared';
import { sanitizeErrorMessage, serializeSafeError } from './errorSerializer';
import {
  verifyMessageSender,
  type SenderVerificationPolicy,
  type VerifiedSender,
} from './senderGuard';

export { PROTOCOL_VERSION };
const DEFAULT_MESSAGE_TIMEOUT_MS = 30_000;

export interface TransportEnvelope<T = unknown> {
  protocolVersion: number;
  requestId: string;
  type: string;
  payload: T;
}

export type TransportResponse<T = unknown> =
  | { ok: true; requestId: string; data: T }
  | { ok: false; requestId: string; error: SerializedError };

export interface SendMessageOptions<TResponse = unknown> {
  requestId?: string;
  timeoutMs?: number;
  responseSchema?: z.ZodType<TResponse>;
  frameId?: number;
}

export function buildMessageEnvelope<T>(
  type: string,
  payload: T,
  requestId = createId('msg'),
): TransportEnvelope<T> {
  return {
    protocolVersion: PROTOCOL_VERSION,
    requestId,
    type,
    payload,
  };
}

export function buildSuccessResponse<T>(requestId: string, data: T): TransportResponse<T> {
  return { ok: true, requestId, data };
}

export function buildErrorResponse(
  requestId: string,
  error: unknown,
  fallbackCode?: PSnapError['code'],
): TransportResponse<never> {
  return {
    ok: false,
    requestId,
    error: serializeSafeError(error, fallbackCode),
  };
}

export function parseEnvelope<T>(
  raw: unknown,
  schema: z.ZodType<TransportEnvelope<T>>,
): TransportEnvelope<T> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.INVALID_MESSAGE,
      message: `Invalid message envelope: ${sanitizeErrorMessage(parsed.error.message)}`,
      recoverable: false,
    });
  }
  if (parsed.data.protocolVersion !== PROTOCOL_VERSION) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.INVALID_MESSAGE,
      message: `Unsupported protocol version: ${parsed.data.protocolVersion}.`,
      recoverable: false,
    });
  }
  return parsed.data;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new PSnapError({
          code: PSNAP_ERROR_CODES.CAPTURE_TIMEOUT,
          message: `Message "${label}" timed out after ${timeoutMs}ms.`,
          recoverable: true,
        }),
      );
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function unwrapResponse<TResponse>(
  raw: unknown,
  expectedRequestId: string,
  responseSchema?: z.ZodType<TResponse>,
): TResponse {
  if (!raw || typeof raw !== 'object' || !('ok' in raw)) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.INVALID_MESSAGE,
      message: 'Received malformed response payload.',
      recoverable: true,
    });
  }
  const resp = raw as TransportResponse<unknown>;
  if (resp.ok === false) {
    throw new PSnapError({
      code: (resp.error?.code as PSnapError['code']) || PSNAP_ERROR_CODES.UNKNOWN,
      message: sanitizeErrorMessage(resp.error?.message ?? 'Request failed.'),
      recoverable: Boolean(resp.error?.recoverable),
    });
  }
  if (resp.requestId && resp.requestId !== expectedRequestId) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.INVALID_MESSAGE,
      message: 'Response requestId did not match outgoing request.',
      recoverable: false,
    });
  }
  if (responseSchema) {
    const parsed = responseSchema.safeParse(resp.data);
    if (!parsed.success) {
      throw new PSnapError({
        code: PSNAP_ERROR_CODES.INVALID_MESSAGE,
        message: `Response schema mismatch: ${sanitizeErrorMessage(parsed.error.message)}`,
        recoverable: false,
      });
    }
    return parsed.data;
  }
  return resp.data as TResponse;
}

export async function sendMessage<TPayload, TResponse = unknown>(
  type: string,
  payload: TPayload,
  options: SendMessageOptions<TResponse> = {},
): Promise<TResponse> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.UNKNOWN,
      message: 'chrome.runtime.sendMessage is unavailable in this environment.',
      recoverable: false,
    });
  }
  const envelope = buildMessageEnvelope(type, payload, options.requestId);
  const timeoutMs = options.timeoutMs ?? DEFAULT_MESSAGE_TIMEOUT_MS;
  const raw = await withTimeout(chrome.runtime.sendMessage(envelope), timeoutMs, type);
  return unwrapResponse<TResponse>(raw, envelope.requestId, options.responseSchema);
}

export async function sendTabMessage<TPayload, TResponse = unknown>(
  tabId: number,
  type: string,
  payload: TPayload,
  options: SendMessageOptions<TResponse> = {},
): Promise<TResponse> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.sendMessage) {
    throw new PSnapError({
      code: PSNAP_ERROR_CODES.UNKNOWN,
      message: 'chrome.tabs.sendMessage is unavailable in this environment.',
      recoverable: false,
    });
  }
  const envelope = buildMessageEnvelope(type, payload, options.requestId);
  const timeoutMs = options.timeoutMs ?? DEFAULT_MESSAGE_TIMEOUT_MS;
  const sendOpts: chrome.tabs.MessageSendOptions =
    options.frameId !== undefined ? { frameId: options.frameId } : {};
  const raw = await withTimeout(
    chrome.tabs.sendMessage(tabId, envelope, sendOpts),
    timeoutMs,
    type,
  );
  return unwrapResponse<TResponse>(raw, envelope.requestId, options.responseSchema);
}

export type MessageHandler<TPayload = unknown, TResult = unknown> = (
  payload: TPayload,
  meta: { requestId: string; type: string; sender: VerifiedSender },
) => Promise<TResult> | TResult;

export interface RegisteredRoute {
  schema: z.ZodType<unknown>;
  policy?: SenderVerificationPolicy;
  handler: MessageHandler<unknown, unknown>;
}

export interface MessageRouterOptions {
  defaultPolicy?: SenderVerificationPolicy;
  runtimeId?: string;
}

export function createValidatedMessageListener(
  routes: ReadonlyMap<string, RegisteredRoute>,
  options: MessageRouterOptions = {},
): (
  raw: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response: TransportResponse<unknown>) => void,
) => boolean {
  return (raw, sender, sendResponse) => {
    if (!raw || typeof raw !== 'object' || !('type' in raw)) {
      return false;
    }
    const candidate = raw as Partial<TransportEnvelope<unknown>>;
    const requestId = typeof candidate.requestId === 'string' ? candidate.requestId : 'unknown';
    const messageType = typeof candidate.type === 'string' ? candidate.type : '';
    const route = routes.get(messageType);
    if (!route) {
      return false;
    }

    void (async () => {
      try {
        if (candidate.protocolVersion !== PROTOCOL_VERSION) {
          throw new PSnapError({
            code: PSNAP_ERROR_CODES.INVALID_MESSAGE,
            message: `Unsupported protocol version: ${String(candidate.protocolVersion)}.`,
            recoverable: false,
          });
        }
        const mergedPolicy: SenderVerificationPolicy = {
          ...options.defaultPolicy,
          ...route.policy,
          runtimeId:
            route.policy?.runtimeId ?? options.runtimeId ?? options.defaultPolicy?.runtimeId,
        };
        const verifiedSender = verifyMessageSender(sender, mergedPolicy);
        const parsed = route.schema.safeParse(candidate.payload);
        if (!parsed.success) {
          throw new PSnapError({
            code: PSNAP_ERROR_CODES.VALIDATION_FAILED,
            message: `Invalid payload for "${messageType}": ${sanitizeErrorMessage(parsed.error.message)}`,
            recoverable: false,
          });
        }
        const data = await route.handler(parsed.data, {
          requestId,
          type: messageType,
          sender: verifiedSender,
        });
        sendResponse(buildSuccessResponse(requestId, data));
      } catch (err) {
        sendResponse(buildErrorResponse(requestId, err));
      }
    })();

    return true;
  };
}
