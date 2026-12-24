export {
  sanitizeErrorMessage,
  serializeSafeError,
  toUnauthorizedSenderError,
} from './errorSerializer';
export {
  EXTENSION_UI_SENDERS,
  TRUSTED_EXTENSION_SENDERS,
  verifyMessageSender,
} from './senderGuard';
export type { SenderContextKind, SenderVerificationPolicy, VerifiedSender } from './senderGuard';
export {
  buildErrorResponse,
  buildMessageEnvelope,
  buildSuccessResponse,
  createValidatedMessageListener,
  parseEnvelope,
  PROTOCOL_VERSION,
  sendMessage,
  sendTabMessage,
} from './transport';
export type {
  MessageHandler,
  MessageRouterOptions,
  RegisteredRoute,
  SendMessageOptions,
  TransportEnvelope,
  TransportResponse,
} from './transport';
