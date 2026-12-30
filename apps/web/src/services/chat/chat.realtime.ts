import { type QueryClient, QueryObserver } from "@tanstack/react-query";
import {
  chatPreviewText,
  SESSION_ENDED_EVENT,
  type AssistantCardEvent,
  type ChatMessage,
  type ChatRoomSummary,
  type ChatStreamGroupReadEvent,
  type ChatStreamPresenceEvent,
  type ChatStreamReadEvent,
  type ChatStreamReadyEvent,
  type ChatStreamTypingEvent,
  type ChatStreamTypingStoppedEvent,
  type NotificationQuietHoursState,
} from "@veolms/contracts";

import { isAccountQuiet } from "../../lib/quiet-hours";
import { setChatStreamCarriesNotifications } from "../../lib/tabLiveStream";
import { getChatPrefs, inQuietHours } from "../../store/chatPrefs.store";
import { setNativeChatOnScreen } from "../../native-bridge";
import { assistantKeys } from "../assistant/assistant.keys";
import { applyAssistantCardEvent } from "../assistant/assistant.live";
import { leaveEndedSession } from "../auth/session-ended";
import {
  notificationKeys,
  noteNotificationQuietHoursWrite,
  quietHoursQueryOptions,
} from "../notifications";
import { whatsAppChatKeys } from "../whatsapp-chats/whatsapp-chats.keys";
import {
  closeChatNotifications,
  isWebPushActive,
  loadWebPush,
} from "../webPush";
import {
  applyGroupRead,
  applyMessages,
  applyPresence,
  applyReceipt,
  applyToRoomList,
  isRoomMuted,
  type ChatThread,
} from "./chat.cache";
import { taskKeys } from "../tasks/tasks.keys";
import { chatKeys } from "./chat.keys";
import { restoreChatCache, startChatCachePersistence } from "./chat.persist";
import { forgetSentReceipts, queueReceipt } from "./chat.receipts";
import { chatService } from "./chat.service";
import { chime } from "./chat.sounds";

/**
 * Live chat over Server-Sent Events (GET /chat/stream), one per tab while a
 * chat screen is open. Events go straight into the query cache.
 *
 * Nothing depends on an event arriving: messages carry gapless numbers, so
 * a gap, a reconnect (`ready`) or `resync` fetches what was missed with
 * GET .../changes?since=. The stream closes 2 minutes after the tab is
 * hidden and reopens when it is shown (CHAT_ROOM_PLAN §14.3), except while
 * desktop notifications are on without web push: then it stays open so
 * they keep coming. With web push the service worker shows them, tab
 * closed or not (services/webPush), and the stream closes as usual.
 */

const HIDDEN_GRACE_MS = 2 * 60_000;
const REFUSED_RETRY_MIN_MS = 5_000;
const REFUSED_RETRY_MAX_MS = 5 * 60_000;
const TYPING_SHOW_MS = 5_000;

let users = 0;
let client: QueryClient | null = null;
let viewer: string | null = null;
let source: EventSource | null = null;
let readyBefore = false;
let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryDelay = REFUSED_RETRY_MIN_MS;
let live = false;
let stopPersisting: (() => void) | undefined;
/** Keeps the account's quiet hours loaded while the stream is used. */
let stopQuietHours: (() => void) | undefined;
const liveListeners = new Set<() => void>();

/** The chats this tab's stream carries (from `ready`, then added/removed). */
const streamRooms = new Set<string>();
/** Chats a reconnect was already tried for: never loop on one. */
const reconnectTried = new Set<string>();
const RECONNECT_GAP_MS = 30_000;
/** "Delivered" already reported per chat, so a list refresh does not repeat it. */
const deliveredSent = new Map<string, number>();
let lastReconnectAt = 0;

/** Opens a chat link in the app (set by useChatStream); else a page load. */
let openLink: ((path: string) => void) | null = null;
export function setChatLinkOpener(opener: ((path: string) => void) | null) {
  openLink = opener;
}

/** Desktop notifications turned on here and allowed by the browser. */
function desktopAlertsOn() {
  return (
    getChatPrefs().desktopAlerts &&
    typeof Notification !== "undefined" &&
    Notification.permission === "granted"
  );
}

/**
 * The account's daily quiet hours are on now: no sound and no alert here
 * either. Answered from the saved times, so nothing can change while a
 * message waits for it. Not known yet counts as quiet.
 */
function accountIsQuiet(): boolean {
  const state = client?.getQueryData<NotificationQuietHoursState>(
    notificationKeys.quietHours(viewer),
  );
  return !state || isAccountQuiet(state);
}

/** Chats on screen right now: their new messages are read, not unread. */
const visibleRooms = new Set<string>();

export function setChatOnScreen(roomId: string, onScreen: boolean) {
  // The phone app does not draw pushes for the chat on screen.
  setNativeChatOnScreen(roomId, onScreen);
  if (onScreen) {
    visibleRooms.add(roomId);
    // Opened here: its notification has been seen.
    void closeChatNotifications(roomId);
  } else visibleRooms.delete(roomId);
}

function setLive(next: boolean) {
  if (live === next) return;
  live = next;
  setChatStreamCarriesNotifications(next);
  for (const listener of liveListeners) listener();
}

export function isChatStreamLive() {
  return live;
}

export function subscribeChatStreamLive(listener: () => void) {
  liveListeners.add(listener);
  return () => liveListeners.delete(listener);
}

// ------------------------------------------------------------------ typing
const typing = new Map<
  string,
  Map<string, { name: string; until: number; recording: boolean }>
>();
const typingListeners = new Set<() => void>();
let typingSnapshot = new Map<string, string[]>();
/** Chats where the names above are recording a voice message. */
let recordingRooms = new Set<string>();

function publishTyping() {
  const now = Date.now();
  const next = new Map<string, string[]>();
  const nextRecording = new Set<string>();
  for (const [roomId, people] of typing) {
    const active = [...people.values()].filter((p) => p.until > now);
    if (active.length === 0) continue;
    // One sign per chat: a recording is said before typing.
    const recorders = active.filter((p) => p.recording);
    if (recorders.length > 0) nextRecording.add(roomId);
    const names = (recorders.length > 0 ? recorders : active).map(
      (p) => p.name,
    );
    const before = typingSnapshot.get(roomId);
    next.set(
      roomId,
      before?.length === names.length &&
        before.every((name, index) => name === names[index])
        ? before
        : names,
    );
  }
  typingSnapshot = next;
  recordingRooms = nextRecording;
  for (const listener of typingListeners) listener();
}

export function subscribeTyping(listener: () => void) {
  typingListeners.add(listener);
  return () => typingListeners.delete(listener);
}

export function getTypingSnapshot() {
  return typingSnapshot;
}

export function isRecordingIn(roomId: string) {
  return recordingRooms.has(roomId);
}

function onTyping(event: ChatStreamTypingEvent) {
  if (event.userId === viewer) return;
  let people = typing.get(event.roomId);
  if (!people) {
    people = new Map();
    typing.set(event.roomId, people);
  }
  people.set(event.userId, {
    name: event.name,
    until: Date.now() + TYPING_SHOW_MS,
    recording: event.activity === "recording",
  });
  publishTyping();
  setTimeout(publishTyping, TYPING_SHOW_MS + 50);
}

function stopTyping(roomId: string, userId: string | undefined) {
  if (!userId) return;
  if (typing.get(roomId)?.delete(userId)) publishTyping();
}

// ------------------------------------------------------------------ events
function parse<T>(event: MessageEvent<string>): T | null {
  try {
    return JSON.parse(event.data) as T;
  } catch {
    return null;
  }
}

/**
 * Brings a cached chat up to the numbers the server reported (room list,
 * room detail): a message the stream did not carry still shows up.
 */
export function syncThreadTo(roomId: string, lastEventSeq: number) {
  if (!client) return;
  const thread = client.getQueryData<ChatThread>(chatKeys.messages(roomId));
  if (thread && lastEventSeq > thread.lastEventSeq) void catchUp(roomId);
}

/**
 * Called with every chat list: catches up cached chats that moved on, and
 * reconnects the stream when the list holds a chat it does not carry (a
 * course you joined after the stream opened), so its messages arrive live.
 */
export function syncWithRoomList(
  rooms: ReadonlyArray<{
    id: string;
    lastSeq: number;
    lastEventSeq: number;
    unreadCount: number;
  }>,
) {
  for (const room of rooms) {
    syncThreadTo(room.id, room.lastEventSeq);
    // Your app has these messages now: the senders' second tick.
    if (
      room.unreadCount > 0 &&
      room.lastSeq > (deliveredSent.get(room.id) ?? 0)
    ) {
      deliveredSent.set(room.id, room.lastSeq);
      queueReceipt(room.id, { deliveredSeq: room.lastSeq });
    }
  }
  if (!source || !live) return;
  const missing = rooms.filter(
    (room) => !streamRooms.has(room.id) && !reconnectTried.has(room.id),
  );
  if (missing.length === 0) return;
  if (Date.now() - lastReconnectAt < RECONNECT_GAP_MS) return;
  for (const room of missing) reconnectTried.add(room.id);
  lastReconnectAt = Date.now();
  close();
  open();
}

async function catchUp(roomId: string) {
  if (!client) return;
  const thread = client.getQueryData<ChatThread>(chatKeys.messages(roomId));
  if (!thread) return;
  try {
    const changes = await chatService.changes(roomId, thread.lastEventSeq);
    if (changes.reset) {
      await client.invalidateQueries({ queryKey: chatKeys.messages(roomId) });
      return;
    }
    applyMessages(client, roomId, changes.messages);
  } catch {
    // The next event or reconnect tries again.
  }
}

// ------------------------------------------------------------------ alerts
/**
 * Settings › Notifications: a sound and (in the background) a desktop
 * alert for a private message, or an @mention in a group, unless the chat
 * is muted or already on screen.
 */
function alertFor(message: ChatMessage) {
  if (!client || message.kind === "system" || message.sender?.id === viewer) {
    return;
  }
  const list = client.getQueryData<{ rooms: ChatRoomSummary[] }>(
    chatKeys.rooms(),
  );
  const room = list?.rooms.find((r) => r.id === message.roomId);
  if (!room || isRoomMuted(room.me)) return;
  const mentioned = Boolean(
    viewer && (message.mentions.includes(viewer) || message.mentionAll),
  );
  const wanted =
    room.kind === "direct" ? room.me.notifyLevel === "all" : mentioned;
  if (!wanted) return;
  // Another tab or app in front counts as away, as on WhatsApp Web.
  const away = document.visibilityState === "hidden" || !document.hasFocus();
  if (!away && visibleRooms.has(message.roomId)) return;
  if (accountIsQuiet()) return;
  const prefs = getChatPrefs();
  const quiet = inQuietHours(prefs.quietHours);
  if (prefs.messageSound && !quiet) chime();
  // With web push the service worker shows it (once for every tab).
  if (away && desktopAlertsOn() && !isWebPushActive()) {
    const who = message.sender?.name ?? "Someone";
    const body = prefs.previews
      ? chatPreviewText(message.body) ||
        (message.attachments[0]?.kind === "audio" ? "Voice message" : "Media")
      : "New message";
    const icon = message.sender?.avatarUrl;
    const alert = new Notification(
      room.kind === "direct" ? who : `${who} @ ${room.title}`,
      {
        body,
        // One per chat: a newer message replaces the last one's alert.
        tag: message.roomId,
        silent: quiet,
        ...(icon && /^https?:\/\//.test(icon) ? { icon } : {}),
      },
    );
    alert.onclick = () => {
      window.focus();
      // The chat opens at this message, blinking.
      const path = `/chat/${message.roomId}?seq=${message.seq}`;
      if (openLink) openLink(path);
      else window.location.assign(path);
      alert.close();
    };
  }
}

/** The chat, if a reaction in it may alert you now. */
function reactionAlertRoom(roomId: string) {
  const room = client
    ?.getQueryData<{ rooms: ChatRoomSummary[] }>(chatKeys.rooms())
    ?.rooms.find((r) => r.id === roomId);
  if (!room || isRoomMuted(room.me) || room.me.notifyLevel === "none") return;
  const away = document.visibilityState === "hidden" || !document.hasFocus();
  if ((!away && visibleRooms.has(roomId)) || accountIsQuiet()) return;
  return { room, away };
}

/**
 * Someone reacted to your message (WhatsApp: "Reacted 👍 to: …"): a sound,
 * and while you're away a notification, unless the chat is muted. With web
 * push the service worker shows it (the server pushes reactions too).
 */
function reactionAlertFor(before: ChatMessage, after: ChatMessage) {
  if (!client || !viewer || after.sender?.id !== viewer || after.deleted) {
    return;
  }
  const added = Object.entries(after.reactions).find(
    ([emoji, count]) => count > (before.reactions[emoji] ?? 0),
  );
  if (!added) return;
  if (!reactionAlertRoom(after.roomId)) return;
  const owner = viewer;
  const [emoji] = added;
  // Who reacted (the newest first); your own reaction alerts no one.
  void chatService
    .messageReactions(after.roomId, after.seq)
    .then(({ reactions }) => reactions.find((r) => r.id !== owner))
    .catch(() => undefined)
    .then((person) => {
      // Meanwhile: signed out, or the chat was opened or muted.
      if (!person || users === 0 || viewer !== owner) return;
      const alerting = reactionAlertRoom(after.roomId);
      if (!alerting) return;
      const { room, away } = alerting;
      const prefs = getChatPrefs();
      const quiet = inQuietHours(prefs.quietHours);
      if (prefs.messageSound && !quiet) chime();
      if (!away || !desktopAlertsOn() || isWebPushActive()) return;
      const who = person.name;
      const what = prefs.previews
        ? chatPreviewText(after.body) ||
          (after.attachments[0]?.kind === "audio" ? "Voice message" : "Media")
        : "your message";
      const alert = new Notification(
        room.kind === "direct" ? who : `${who} @ ${room.title}`,
        {
          body: `Reacted ${person?.emoji ?? emoji} to: ${what}`,
          tag: `${after.roomId}:reaction`,
          silent: quiet,
        },
      );
      alert.onclick = () => {
        window.focus();
        const path = `/chat/${after.roomId}?seq=${after.seq}`;
        if (openLink) openLink(path);
        else window.location.assign(path);
        alert.close();
      };
    });
}

let roomListTimer: ReturnType<typeof setTimeout> | undefined;
/** One chat list refresh for a burst of changes. */
function refreshRoomListSoon() {
  clearTimeout(roomListTimer);
  roomListTimer = setTimeout(() => {
    void client?.invalidateQueries({ queryKey: chatKeys.rooms() });
  }, 800);
}

function onMessage(
  message: ChatMessage | { pointer: true; roomId: string },
  isNew: boolean,
) {
  if (!client) return;
  if ("pointer" in message) {
    void catchUp(message.roomId);
    return;
  }
  const thread = client.getQueryData<ChatThread>(
    chatKeys.messages(message.roomId),
  );
  // A gap: something was missed; fetch it rather than show holes.
  if (thread && isNew && message.seq > thread.lastSeq + 1) {
    void catchUp(message.roomId);
  }
  if (!isNew) {
    const before = thread?.messages.find((m) => m.seq === message.seq);
    if (before) reactionAlertFor(before, message);
    // A reaction changed: the chat list's "Reacted 👍 to: …" catches up.
    if (
      !before ||
      JSON.stringify(before.reactions) !== JSON.stringify(message.reactions)
    ) {
      refreshRoomListSoon();
    }
  }
  applyMessages(client, message.roomId, [message]);
  const open =
    visibleRooms.has(message.roomId) && document.visibilityState === "visible";
  applyToRoomList(client, message, { viewerId: viewer, isNew, open });
  if (isNew) {
    alertFor(message);
    stopTyping(message.roomId, message.sender?.id);
    if (message.sender && message.sender.id !== viewer) {
      // In a private chat, the other person writing means they have read
      // up to here (the server counts it so, without a read event): your
      // ticks turn blue now, as they would after a reload. Claude replies
      // within a second of reading, so this is how its ticks show.
      const room =
        client.getQueryData<ChatRoomSummary>(chatKeys.room(message.roomId)) ??
        client
          .getQueryData<{ rooms: ChatRoomSummary[] }>(chatKeys.rooms())
          ?.rooms.find((r) => r.id === message.roomId);
      if (room?.kind === "direct") {
        applyReceipt(
          client,
          {
            roomId: message.roomId,
            userId: message.sender.id,
            readSeq: message.seq,
            deliveredSeq: message.seq,
          },
          viewer,
        );
      }
    }
    if (message.sender?.id !== viewer) {
      queueReceipt(
        message.roomId,
        open ? { readSeq: message.seq } : { deliveredSeq: message.seq },
      );
    }
  }
  // A chat the list does not know yet (a new private chat): reload the list.
  const list = client.getQueryData<{ rooms: Array<{ id: string }> }>(
    chatKeys.rooms(),
  );
  if (list && !list.rooms.some((r) => r.id === message.roomId)) {
    void client.invalidateQueries({ queryKey: chatKeys.rooms() });
  }
}

/**
 * A stream that went quiet. The server sends `ping` every 25 s; a
 * connection that died without closing (a phone or laptop that slept, a
 * network change, a proxy that dropped it) brings nothing and reports no
 * error, so the chat list and new messages stood still until a chat was
 * opened. Once a stream has shown its pings, this long without one means it
 * is gone: it is opened again, and its `ready` catches up what was missed.
 */
const STREAM_SILENT_MS = 65_000;
const STREAM_WATCH_MS = 15_000;
let lastStreamEventAt = 0;
let streamPings = false;
let watchTimer: ReturnType<typeof setInterval> | undefined;

function streamSilent(): boolean {
  return (
    source !== null &&
    streamPings &&
    Date.now() - lastStreamEventAt > STREAM_SILENT_MS
  );
}

/** Opens the stream again now (it is gone, or the network came back). */
function reopen() {
  if (users === 0) return;
  close();
  open();
}

function watchStream() {
  if (streamSilent()) reopen();
}

function onOnline() {
  // A new network: the old connection is likely gone, whatever it says.
  if (source) reopen();
  else open();
}

function attach(next: EventSource) {
  lastStreamEventAt = Date.now();
  streamPings = false;
  next.addEventListener("ping", () => {
    lastStreamEventAt = Date.now();
    streamPings = true;
  });
  next.addEventListener(SESSION_ENDED_EVENT, () => {
    if (client) void leaveEndedSession(client);
  });
  next.addEventListener("ready", (event) => {
    lastStreamEventAt = Date.now();
    retryDelay = REFUSED_RETRY_MIN_MS;
    setLive(true);
    const ready = parse<ChatStreamReadyEvent>(event as MessageEvent<string>);
    if (!client || !ready) return;
    streamRooms.clear();
    for (const head of ready.rooms) streamRooms.add(head.id);
    for (const head of ready.rooms) {
      const thread = client.getQueryData<ChatThread>(
        chatKeys.messages(head.id),
      );
      if (!thread) continue;
      if (
        head.lastEventSeq !== thread.lastEventSeq ||
        head.lastSeq < thread.lastSeq
      ) {
        // Numbers went back: a failover lost the newest messages; reload.
        if (head.lastSeq < thread.lastSeq) {
          void client.invalidateQueries({
            queryKey: chatKeys.messages(head.id),
          });
        } else {
          void catchUp(head.id);
        }
      }
    }
    // The first time too: an answer asked for while signing in is refused,
    // and without one this tab stays silent.
    void client.invalidateQueries({
      queryKey: notificationKeys.quietHours(viewer),
    });
    // The first time too: one may have gone out before the stream was here.
    void client.invalidateQueries({ queryKey: chatKeys.scheduled() });
    if (readyBefore) {
      void client.invalidateQueries({ queryKey: chatKeys.rooms() });
      // Read receipts and presence sent while the stream was away are not
      // sent again: the chats' details (ticks, "last seen", online) are
      // asked for afresh. Only the open ones reload now.
      void client.invalidateQueries({ queryKey: [...chatKeys.all, "room"] });
      // Claude's replies changed while the stream was away (or finished):
      // the open chat's cards load again.
      void client.invalidateQueries({
        queryKey: [...assistantKeys.all, "cards"],
      });
    }
    readyBefore = true;
  });
  next.addEventListener("chat.message", (event) => {
    const data = parse<ChatMessage>(event as MessageEvent<string>);
    if (data) onMessage(data, true);
  });
  next.addEventListener("chat.message_updated", (event) => {
    const data = parse<ChatMessage>(event as MessageEvent<string>);
    if (data) onMessage(data, false);
  });
  next.addEventListener("assistant.card", (event) => {
    const data = parse<AssistantCardEvent>(event as MessageEvent<string>);
    if (data && client) applyAssistantCardEvent(client, data);
  });
  next.addEventListener("chat.read", (event) => {
    const data = parse<ChatStreamReadEvent>(event as MessageEvent<string>);
    if (data && client) applyReceipt(client, data, viewer);
    // Read on another device or tab: its notification here can go.
    if (data && data.userId === viewer)
      void closeChatNotifications(data.roomId, data.readSeq);
  });
  next.addEventListener("chat.group_read", (event) => {
    const data = parse<ChatStreamGroupReadEvent>(event as MessageEvent<string>);
    if (data && client) applyGroupRead(client, data);
  });
  next.addEventListener("chat.presence", (event) => {
    const data = parse<ChatStreamPresenceEvent>(event as MessageEvent<string>);
    if (data && client) applyPresence(client, data);
  });
  next.addEventListener("chat.typing", (event) => {
    const data = parse<ChatStreamTypingEvent>(event as MessageEvent<string>);
    if (data) onTyping(data);
  });
  next.addEventListener("chat.typing_stopped", (event) => {
    const data = parse<ChatStreamTypingStoppedEvent>(
      event as MessageEvent<string>,
    );
    if (data) stopTyping(data.roomId, data.userId);
  });
  next.addEventListener("chat.room_updated", (event) => {
    const data = parse<{ roomId: string }>(event as MessageEvent<string>);
    if (!data || !client) return;
    void client.invalidateQueries({ queryKey: chatKeys.room(data.roomId) });
    void client.invalidateQueries({ queryKey: chatKeys.rooms() });
    // Someone was added or removed.
    void client.invalidateQueries({
      queryKey: [...chatKeys.all, "members", data.roomId],
    });
    // A task made from a message here was made, finished or forwarded.
    void client.invalidateQueries({ queryKey: taskKeys.all });
  });
  next.addEventListener("chat.room_added", (event) => {
    const data = parse<{ roomId: string }>(event as MessageEvent<string>);
    if (!data || !client) return;
    streamRooms.add(data.roomId);
    void client.invalidateQueries({ queryKey: chatKeys.rooms() });
    void client.invalidateQueries({ queryKey: chatKeys.room(data.roomId) });
  });
  next.addEventListener("chat.removed", (event) => {
    const data = parse<{ roomId: string }>(event as MessageEvent<string>);
    if (!data || !client) return;
    streamRooms.delete(data.roomId);
    void client.invalidateQueries({ queryKey: chatKeys.rooms() });
    void client.invalidateQueries({ queryKey: chatKeys.room(data.roomId) });
    client.removeQueries({ queryKey: chatKeys.messages(data.roomId) });
  });
  next.addEventListener("chat.scheduled", () => {
    void client?.invalidateQueries({ queryKey: chatKeys.scheduled() });
  });
  next.addEventListener("resync", () => {
    if (!client) return;
    void client.invalidateQueries({ queryKey: chatKeys.all });
  });
  next.addEventListener("notifications.changed", () => {
    void client?.invalidateQueries({ queryKey: notificationKeys.summary() });
    void client?.invalidateQueries({ queryKey: notificationKeys.lists() });
    // Quiet hours may have been changed on another device: an answer still
    // on its way may be from before that.
    noteNotificationQuietHoursWrite(viewer);
    void client?.invalidateQueries({
      queryKey: notificationKeys.quietHours(viewer),
    });
    // Also says a WhatsApp chat changed; only what is on screen reloads.
    void client?.invalidateQueries({ queryKey: whatsAppChatKeys.all });
  });
  next.onerror = () => {
    setLive(false);
    if (next.readyState === EventSource.CLOSED && source === next) {
      // Signed out while this tab was hidden, perhaps.
      if (client) void leaveEndedSession(client);
      source = null;
      clearTimeout(retryTimer);
      // Busy or refused: come back later, with jitter so a deploy does not
      // bring every tab back in the same second.
      const wait = retryDelay + Math.floor(Math.random() * retryDelay);
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        open();
      }, wait);
      retryDelay = Math.min(retryDelay * 2, REFUSED_RETRY_MAX_MS);
    }
  };
}

function open() {
  if (source || users === 0 || document.visibilityState === "hidden") return;
  source = chatService.openStream();
  attach(source);
}

function close() {
  clearTimeout(retryTimer);
  retryTimer = undefined;
  source?.close();
  source = null;
  setLive(false);
}

function onVisibilityChange() {
  if (document.visibilityState === "hidden") {
    clearTimeout(hiddenTimer);
    hiddenTimer = setTimeout(() => {
      if (!desktopAlertsOn() || isWebPushActive()) close();
    }, HIDDEN_GRACE_MS);
    return;
  }
  clearTimeout(hiddenTimer);
  if (!source) {
    open();
  } else if (streamSilent()) {
    reopen();
  }
}

/** A notification was clicked: open its chat in this tab, no reload. */
function onWorkerMessage(event: MessageEvent) {
  const data = event.data as { type?: string; path?: string } | null;
  if (data?.type !== "veolms:open" || typeof data.path !== "string") return;
  if (!data.path.startsWith("/")) return;
  if (openLink) openLink(data.path);
  else window.location.assign(data.path);
}

/** Keeps this browser's push subscription saved, once the page is quiet. */
function syncWebPushWhenIdle(viewerId: string) {
  const run = () =>
    void loadWebPush()
      .then((webPush) => webPush.syncWebPush(viewerId))
      .catch(() => {
        // Tried again on the next visit.
      });
  if ("requestIdleCallback" in window) {
    window.requestIdleCallback(run, { timeout: 10_000 });
  } else setTimeout(run, 3_000);
}

/** Joins the tab's chat stream; returns the function that leaves it. */
export function startChatStream(
  queryClient: QueryClient,
  viewerId: string | null,
) {
  if (
    typeof window === "undefined" ||
    typeof window.EventSource === "undefined"
  ) {
    return () => {};
  }
  client = queryClient;
  viewer = viewerId;
  users += 1;
  if (users === 1) {
    forgetSentReceipts();
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", onOnline);
    watchTimer = setInterval(watchStream, STREAM_WATCH_MS);
    navigator.serviceWorker?.addEventListener("message", onWorkerMessage);
    if (viewerId) syncWebPushWhenIdle(viewerId);
    // Last visit's chats first (instant), then the stream catches them up.
    if (viewerId) {
      void restoreChatCache(queryClient, viewerId);
      stopPersisting = startChatCachePersistence(queryClient, viewerId);
      stopQuietHours = new QueryObserver(
        queryClient,
        quietHoursQueryOptions(queryClient, viewerId),
      ).subscribe(() => {});
    }
    open();
  }
  let left = false;
  return () => {
    if (left) return;
    left = true;
    users -= 1;
    if (users === 0) {
      stopPersisting?.();
      stopPersisting = undefined;
      stopQuietHours?.();
      stopQuietHours = undefined;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", onOnline);
      clearInterval(watchTimer);
      watchTimer = undefined;
      navigator.serviceWorker?.removeEventListener("message", onWorkerMessage);
      clearTimeout(hiddenTimer);
      close();
      readyBefore = false;
      retryDelay = REFUSED_RETRY_MIN_MS;
    }
  };
}
