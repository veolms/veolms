/**
 * Chat: course groups, team groups and private chats (CHAT_ROOM_PLAN.md).
 * Routes are autoloaded from the feature folders; this is what other
 * modules and the background jobs may use.
 */
export { createChatRetention } from "./retention/retention.service.ts";
export { createChatOwnFiles } from "./uploads/own-files.ts";
export { createChatTaskReminders } from "./task-items/tasks.reminder.ts";
export {
  createChatAssistantBridge,
  type ChatAssistantBridge,
} from "./assistants/assistant-bridge.service.ts";
export {
  CHAT_CHANNEL,
  decodeChatEvent,
  encodeChatEvent,
  type ChatBusEvent,
} from "./realtime/chat-bus.ts";
export {
  createChatPushSource,
  chatMessageSentEventSchema,
} from "./push/chat-push.service.ts";
