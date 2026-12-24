import { toPSnapError, type SerializedError } from '@/shared/errors';
import { createId } from '@/shared/utilities';
import {
  PROTOCOL_VERSION,
  type MessageEnvelope,
  type MessagePayloadMap,
  type MessageResponse,
  type MessageType,
} from './types';

export function createMessageEnvelope<K extends MessageType>(
  type: K,
  payload: MessagePayloadMap[K],
  requestId: string = createId('msg'),
): MessageEnvelope<MessagePayloadMap[K], K> {
  return {
    protocolVersion: PROTOCOL_VERSION,
    requestId,
    type,
    payload,
  };
}

export function createSuccessResponse<T>(requestId: string, data: T): MessageResponse<T> {
  return {
    ok: true,
    requestId,
    data,
  };
}

export function createErrorResponse(
  requestId: string,
  error: SerializedError | unknown,
): MessageResponse<never> {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    'message' in error &&
    'recoverable' in error
  ) {
    return {
      ok: false,
      requestId,
      error: error as SerializedError,
    };
  }
  return {
    ok: false,
    requestId,
    error: toPSnapError(error).toPayload(),
  };
}
