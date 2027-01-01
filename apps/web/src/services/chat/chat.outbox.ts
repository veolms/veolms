import type { QueryClient } from "@tanstack/react-query";
import {
  CHAT_BODY_MAX_CHARS,
  CHAT_SCHEDULED_HOLD_SECONDS,
  isStorageErrorCode,
  type ChatAttachment,
  type ChatMessage,
  type ChatRoomDetail,
  type ChatScheduledMessage,
  type ChatUploadKind,
  type StorageErrorCode,
  type VeoAgentInfoResponse,
} from "@veolms/contracts";

import { CHAT_OTHER_ACCOUNT } from "@veolms/contracts/chat-account";
import {
  getApiError,
  isClientError,
  isFinalRefusal,
  type ApiError,
} from "../../lib/api-error";
import { pageBeforeChat } from "../../lib/pageBeforeChat";
import { holdPageReload, holdPageReloadWhile } from "../../lib/chunk-reload";
import {
  CHAT_OUTBOX_FORGOTTEN,
  dropOutgoing,
  keepOutgoing,
  listOutgoing,
  readOutgoing,
  updateOutgoing,
  type StoredOutgoing,
} from "../../lib/chatOutboxDb";
import { forgetIfAgreed } from "../../lib/waitingActionsDb";
import { storageKeys } from "../storage";
import {
  applyMessages,
  applyScheduled,
  applyToRoomList,
  hasLeft,
  markRoomRead,
} from "./chat.cache";
import { chatKeys } from "./chat.keys";
import { chatService } from "./chat.service";
import { veoAgentKeys } from "../veo-agent/veo-agent.keys";
import { veoAgentService } from "../veo-agent/veo-agent.service";
import { getChatPrefs } from "../../store/chatPrefs.store";
import type { SendQuality } from "../../chat/mediaQuality";
import type { ImageEdits, Size, VideoEdits } from "@veolms/image-editor";
import { sentPop } from "./chat.sounds";

/**
 * Messages on their way (WhatsApp's clock icon). A message shows at once;
 * its files upload with progress, then it is sent with a client id, so a
 * retry after a network failure is never stored twice. Messages of one
 * chat go out in order. This is local UI state for things the server does
 * not have yet; once sent, the message lives in the query cache.
 *
 * Kept on the device from the moment Send is pressed (IndexedDB, files
 * included: lib/chatOutboxDb.ts) until the server has the message. With no
 * connection a message waits ("waiting") and goes by itself when the
 * connection is back; a tab closed, a reload or a laptop that slept sends
 * it when the app is open again (`resumeOutbox`). It is shown as sent only
 * once the server answers with it, never before. One tab sends a message
 * at a time (a Web Lock per message), and the client id makes a second
 * try the same message, never a second one.
 */

export interface OutgoingFile {
  localId: string;
  file: Blob;
  kind: ChatUploadKind;
  name: string;
  mimeType: string;
  width?: number;
  height?: number;
  durationMs?: number;
  waveform?: number[];
  /** A local preview (object URL) for photos and videos. */
  previewUrl: string | null;
  progress: number;
  attachment: ChatAttachment | null;
  /** The file as picked; `file` becomes the copy sent (Standard / HD). */
  original?: Blob;
  /** Done making the copy to send (kept across a retry). */
  prepared?: boolean;
  /** 0–1 while the copy to send is being made (a video takes a while). */
  preparing?: number;
  /** What was done to a photo before sending; drawn over the original. */
  edits?: ImageEdits;
  /** The original's size, when `width` and `height` are the edited one's. */
  source?: Size;
  /** A video's trim, and whether its sound is sent. */
  videoEdits?: VideoEdits;
  /**
   * The upload under way: after a tab closed mid-upload, asking the server
   * to finish it first may spare sending the file again.
   */
  uploadId?: string;
  storageUploadId?: string;
}

export interface OutgoingMessage {
  clientId: string;
  /**
   * Whose message it is: it is only ever sent for that account (another
   * person signing in on the same tab never sends it).
   */
  account: string | null;
  roomId: string;
  body: string;
  replyTo: {
    seq: number;
    senderName: string | null;
    preview: string;
    media?: NonNullable<ChatMessage["replyTo"]>["media"];
    /**
     * A reply to a message still on its way (no number yet): it is sent
     * after that one, with that one's number.
     */
    clientId?: string;
    /** "Reply privately": the group the quoted message is in. */
    roomId?: string;
    roomName?: string | null;
  } | null;
  mentions: string[];
  /** Their names, to show the mentions while it is on its way. */
  mentioned?: { id: string; name: string }[];
  mentionAll: boolean;
  files: OutgoingFile[];
  /** How photos, videos and audio go: smaller (Standard) or HD. */
  quality?: SendQuality;
  /**
   * `sending`: going now. `waiting`: no connection; it goes by itself when
   * the connection is back. `failed`: needs the sender (Retry / Discard).
   */
  status: "sending" | "waiting" | "failed";
  error: string | null;
  /**
   * Why it failed, when it was the sender's storage space (full, or uploads
   * turned off): the message then offers "Request more space".
   */
  errorCode?: StorageErrorCode | null;
  createdAt: string;
  /** To the Veo Agent: the page they came from (lost with the tab). */
  fromPage?: string | undefined;
  /**
   * Sent later (`/schedule`): its files go up now, then it waits on the
   * server for its time. Shown in the list of what waits, not in the chat.
   */
  schedule?: {
    sendAt: string;
    /**
     * The server was asked to save it and no answer has come: it may have
     * it. Marked is what was changed here since, which it has to hear.
     */
    asked?: { body?: true; sendAt?: true };
    /**
     * New files for a message that already waits there, and the files of it
     * that stay. `thenSend`: Send now was pressed with them. `sameText`: its
     * words were not changed here, so they stay as the server has them.
     */
    edit?: {
      id: string;
      keepIds: string[];
      thenSend?: boolean;
      sameText?: boolean;
    };
  } | null;
}

const outbox = new Map<string, OutgoingMessage[]>();
const listeners = new Set<() => void>();
const running = new Set<string>();
let snapshot = new Map<string, OutgoingMessage[]>();
/** Those for later, all chats together: not among a chat's messages. */
let scheduled: OutgoingMessage[] = [];
/** Being sent by this tab now, from either queue of its chat. */
const inFlight = new Map<string, Promise<unknown>>();

/** Who sends, for messages resumed without a screen asking (see `wake`). */
let lastClient: QueryClient | null = null;
let lastViewer: string | null = null;

/**
 * Lets go of every message on its way in this tab (not of what is kept on
 * the device): the session ended, or another account is now signed in.
 * A shared computer's next person never sees, nor sends, them.
 */
function forgetInMemory() {
  for (const list of outbox.values()) {
    for (const message of list) {
      for (const file of message.files) {
        if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
      }
    }
  }
  outbox.clear();
  kept.clear();
  safeListeners.clear();
  sentSeqs.clear();
  sentFiles.clear();
  if (wakeTimer) clearTimeout(wakeTimer);
  wakeTimer = null;
  publish();
}

/** The account sending now; another one than before empties this tab's queue. */
function signedInAs(client: QueryClient, viewerId: string | null) {
  if (lastViewer !== null && viewerId !== lastViewer) forgetInMemory();
  lastClient = client;
  lastViewer = viewerId;
}

if (typeof window !== "undefined") {
  // The session ended (lib/chatOutboxDb.ts forgets what is kept).
  window.addEventListener(CHAT_OUTBOX_FORGOTTEN, () => {
    forgetInMemory();
    lastViewer = null;
  });
}

/**
 * Each message as kept on the device: what was picked (the bytes kept are
 * the originals), by client id. Absent when it could not be kept.
 */
const kept = new Map<string, StoredOutgoing>();

// One not kept (no storage, or not yet) is only in this tab, whether it is
// going, waiting or failed: the app does not reload itself until it is sent,
// discarded or kept.
holdPageReloadWhile(() =>
  [...outbox.values()].some((list) =>
    list.some((message) => !kept.has(message.clientId)),
  ),
);

/** Who wants to know that a message can no longer be lost (`onSafe`). */
const safeListeners = new Map<string, () => void>();

function nowSafe(clientId: string) {
  safeListeners.get(clientId)?.();
  safeListeners.delete(clientId);
}

/** The list drawn before, when nothing in it changed. */
function sameOr(before: OutgoingMessage[] | undefined, now: OutgoingMessage[]) {
  return before?.length === now.length &&
    before.every((message, index) => message === now[index])
    ? before
    : now;
}

function publish() {
  const before = snapshot;
  snapshot = new Map(
    [...outbox].map(([roomId, all]) => [
      roomId,
      sameOr(
        before.get(roomId),
        all.filter((message) => !message.schedule),
      ),
    ]),
  );
  scheduled = sameOr(
    scheduled,
    [...outbox.values()].flat().filter((message) => message.schedule),
  );
  for (const listener of listeners) listener();
}

export function subscribeOutbox(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getOutboxSnapshot() {
  return snapshot;
}

/** Messages for later whose files still go up. */
export function getScheduledUploads() {
  return scheduled;
}

function find(roomId: string, clientId: string) {
  return outbox.get(roomId)?.find((m) => m.clientId === clientId);
}

function update(
  roomId: string,
  clientId: string,
  change: Partial<OutgoingMessage>,
) {
  const list = outbox.get(roomId);
  const index = list?.findIndex((m) => m.clientId === clientId) ?? -1;
  if (!list || index < 0) return;
  list[index] = { ...list[index]!, ...change };
  publish();
}

/** The fields kept for a file, besides its bytes. */
function storedFile(file: OutgoingFile) {
  return {
    localId: file.localId,
    kind: file.kind,
    name: file.name,
    mimeType: file.mimeType,
    width: file.width,
    height: file.height,
    durationMs: file.durationMs,
    waveform: file.waveform,
    edits: file.edits,
    source: file.source,
    videoEdits: file.videoEdits,
    attachment: file.attachment,
    uploadId: file.uploadId,
    storageUploadId: file.storageUploadId,
  };
}
type StoredFile = ReturnType<typeof storedFile>;

/**
 * Writes the message's state (status, uploads done) over what is kept.
 * The files' picked names and types stay those of the bytes kept.
 */
async function save(message: OutgoingMessage | undefined) {
  if (!message) return;
  const stored = kept.get(message.clientId);
  if (!stored) return;
  const files = (stored.files as StoredFile[]).map((file) => {
    const now = message.files.find((f) => f.localId === file.localId);
    return now
      ? {
          ...file,
          attachment: now.attachment,
          uploadId: now.uploadId,
          storageUploadId: now.storageUploadId,
        }
      : file;
  });
  const next: StoredOutgoing = {
    ...stored,
    files,
    body: message.body,
    mentions: message.mentions,
    mentionAll: message.mentionAll,
    status: message.status,
    error: message.error,
    errorCode: message.errorCode ?? null,
    schedule: message.schedule ?? null,
  };
  kept.set(message.clientId, next);
  await updateOutgoing(next);
}

async function remove(roomId: string, clientId: string) {
  const list = outbox.get(roomId);
  if (!list) return;
  const message = list.find((m) => m.clientId === clientId);
  // This browser's copies are let go a while later: a photo just sent may
  // still be open in the viewer (it showed broken when let go at once).
  const previews = (message?.files ?? [])
    .map((file) => file.previewUrl)
    .filter((url): url is string => Boolean(url));
  if (previews.length > 0) {
    setTimeout(() => {
      for (const url of previews) URL.revokeObjectURL(url);
    }, 5 * 60_000);
  }
  outbox.set(
    roomId,
    list.filter((m) => m.clientId !== clientId),
  );
  kept.delete(clientId);
  nowSafe(clientId);
  publish();
  await dropOutgoing(
    clientId,
    (message?.files ?? []).map((file) => file.localId),
  );
}

/**
 * The edited copy of a photo or video. When it can't be made the message
 * fails (and can be retried): the original never goes in its place, as it
 * would show what was blurred, covered or cut away.
 */
async function editedCopy(
  file: OutgoingFile,
  quality: SendQuality,
  onProgress: (fraction: number) => void,
) {
  try {
    const { prepareEdited } = await import("../../chat/media-editor");
    return await prepareEdited(file, quality, onProgress);
  } catch (error) {
    if (
      error instanceof DOMException &&
      (error.name === "NotReadableError" || error.name === "NotFoundError")
    ) {
      throw error;
    }
    throw new Error(
      `Not sent: your edits to ${file.name} couldn’t be applied. Tap Retry.`,
    );
  }
}

/**
 * An upload a closed tab left half done: if the file did arrive, the
 * server finishes it; otherwise it starts again from the beginning.
 */
async function finishEarlierUpload(file: OutgoingFile, account: string | null) {
  if (!file.uploadId) return null;
  try {
    const { attachment } = await chatService.completeUpload(
      file.uploadId,
      file.storageUploadId,
      account,
    );
    return attachment;
  } catch (error) {
    if (isConnectionError(error) || isOtherAccount(error)) throw error;
    file.uploadId = undefined;
    file.storageUploadId = undefined;
    return null;
  }
}

async function uploadFile(
  roomId: string,
  message: OutgoingMessage,
  file: OutgoingFile,
): Promise<ChatAttachment> {
  if (file.attachment) return file.attachment;
  const earlier = await finishEarlierUpload(file, message.account);
  if (earlier) {
    file.attachment = earlier;
    file.progress = 1;
    save(find(roomId, message.clientId));
    return earlier;
  }
  if (!file.prepared) {
    // The copy to send: a smaller one in Standard (made here, in the
    // browser), or the original. Kept, so a retry doesn't make it again.
    const quality = message.quality ?? "standard";
    const onProgress = (fraction: number) => {
      file.preparing = fraction;
      update(roomId, message.clientId, { files: [...message.files] });
    };
    file.original ??= file.file;
    if (file.edits || file.videoEdits) {
      Object.assign(file, await editedCopy(file, quality, onProgress));
    } else {
      const { prepareForSending } = await import("../../chat/mediaQuality");
      const ready = await prepareForSending(file, quality, onProgress).catch(
        () => null,
      );
      if (ready) Object.assign(file, ready);
    }
    file.prepared = true;
    file.preparing = undefined;
    update(roomId, message.clientId, { files: [...message.files] });
  }
  const start = await chatService.startUpload(
    roomId,
    {
      kind: file.kind,
      name: file.name,
      mimeType: file.mimeType,
      size: file.file.size,
      ...(file.width ? { width: file.width } : {}),
      ...(file.height ? { height: file.height } : {}),
      ...(file.durationMs !== undefined ? { durationMs: file.durationMs } : {}),
      ...(file.waveform ? { waveform: file.waveform } : {}),
    },
    message.account,
  );
  file.uploadId = start.uploadId;
  file.storageUploadId = start.multipart?.storageUploadId;
  save(find(roomId, message.clientId));
  try {
    await chatService.putFile(start, file.file, (fraction) => {
      file.progress = fraction;
      update(roomId, message.clientId, { files: [...message.files] });
    });
    uploadedHere.add(file.file);
  } catch (error) {
    // Known not to have arrived: a retry here starts a new upload. Only
    // an upload a closed tab left behind (outcome unknown) is offered to
    // the server to finish first.
    file.uploadId = undefined;
    file.storageUploadId = undefined;
    save(find(roomId, message.clientId));
    throw error;
  }
  const { attachment } = await chatService.completeUpload(
    start.uploadId,
    start.multipart?.storageUploadId,
    message.account,
  );
  file.attachment = attachment;
  file.progress = 1;
  save(find(roomId, message.clientId));
  return attachment;
}

/**
 * Your first message of a request (a private chat they have not accepted):
 * the box closes until they answer, without a reload, as the server will
 * refuse a second one.
 */
function markRequestPending(
  client: QueryClient,
  roomId: string,
  viewerId: string | null,
) {
  const key = chatKeys.room(roomId);
  const room = client.getQueryData<ChatRoomDetail>(key);
  if (
    !room ||
    !viewerId ||
    room.kind !== "direct" ||
    room.directStatus !== "requested" ||
    !room.requestedByMe ||
    room.me.cannotPostReason === "request_pending"
  ) {
    return;
  }
  client.setQueryData<ChatRoomDetail>(key, {
    ...room,
    me: { ...room.me, canPost: false, cannotPostReason: "request_pending" },
  });
  void client.invalidateQueries({ queryKey: key });
}

/**
 * Files that went up from this tab: exactly the bytes the server holds (a
 * message brought back after a closed tab has only the untouched original).
 */
const uploadedHere = new WeakSet<Blob>();
/** A photo's id while it was on its way → its upload's, which it has now. */
const sentFiles = new Map<string, string>();

/** The id a photo goes by now (the viewer follows it from sending to sent). */
export const sentFileId = (id: string) => sentFiles.get(id) ?? id;
/** The id it had on its way: the same before and after it is sent. */
export function queuedFileId(id: string): string {
  for (const [queued, sent] of sentFiles) if (sent === id) return queued;
  return id;
}

/**
 * As a send starts, for a message with photos: where they are handed over,
 * and what keeps them once sent. Never fails the send.
 */
async function photoHandover(message: OutgoingMessage) {
  if (!message.files.some((file) => file.kind === "image")) return null;
  const source = await import("../../chat/chatMediaSource").catch(() => null);
  return source && { source, keep: source.sentPhotoKeeper() };
}

/**
 * Before the message is sent (the live stream may bring it before the send
 * answers): the photos' own bytes become this page's copies of the uploads,
 * so the sender never downloads them again. Returns what to keep once sent.
 */
function handOverPhotos(
  message: OutgoingMessage,
  handover: Awaited<ReturnType<typeof photoHandover>>,
) {
  const photos = message.files.flatMap((file) => {
    if (file.kind !== "image" || !file.attachment) return [];
    sentFiles.set(file.localId, file.attachment.id);
    return uploadedHere.has(file.file)
      ? [[file.attachment.id, file.file] as const]
      : [];
  });
  for (const [id, blob] of photos) handover?.source.adoptSentPhoto(id, blob);
  return () => {
    for (const [id, blob] of photos) handover?.keep(id, blob);
  };
}

/** Numbers of messages this tab sent, by their client id (replies to them). */
const sentSeqs = new Map<string, number>();

/** The number to quote: the message's own, or once it has been sent. */
function replySeq(
  roomId: string,
  replyTo: NonNullable<OutgoingMessage["replyTo"]>,
): number | "waiting" | null {
  if (replyTo.seq > 0) return replyTo.seq;
  if (!replyTo.clientId) return null;
  const sent = sentSeqs.get(replyTo.clientId);
  if (sent) return sent;
  // Still in the queue (sending or not sent): this reply waits for it.
  return outbox.get(roomId)?.some((m) => m.clientId === replyTo.clientId)
    ? "waiting"
    : null;
}

/**
 * No answer at all (offline, the line dropped, the laptop slept): the
 * message waits and goes by itself, rather than asking for Retry. An answer
 * that refuses it (full storage, a file too big) still fails.
 */
function isConnectionError(error: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  // The upload's own request got no answer (see putBlob).
  if (error instanceof Error && error.message === "Upload failed") return true;
  if (
    error instanceof TypeError &&
    /fetch|network|load failed/iu.test(error.message)
  ) {
    return true;
  }
  const { code } = getApiError(error);
  return code === "ERR_NETWORK" || code === "ECONNABORTED";
}

/** Someone else signed in meanwhile: it waits for the person who wrote it. */
const isOtherAccount = (error: unknown) =>
  getApiError(error).code === CHAT_OTHER_ACCOUNT;

/**
 * What a learner reads under a message that did not go: never a code or a
 * server's own words ("Upload failed (403)", a schema error).
 */
function sendErrorText(error: unknown): string {
  if (
    error instanceof DOMException &&
    (error.name === "NotReadableError" || error.name === "NotFoundError")
  ) {
    return "This file can’t be read any more. Discard it and pick it again.";
  }
  if (error instanceof Error && error.message.startsWith("Upload failed")) {
    return "Couldn’t upload. Check your connection and tap Retry.";
  }
  if (error instanceof Error && error.message.startsWith("Not sent:")) {
    return error.message;
  }
  return getApiError(error).message;
}

const sendLock = (clientId: string) => `veolms-chat-send:${clientId}`;

/**
 * Per message on its way: whether it is this tab that sends it. Known once it
 * has the lock and what other tabs made of the message.
 */
const sendsHere = new Map<string, Promise<boolean>>();

/**
 * Runs `work` while this tab holds the message's lock; false (and nothing
 * run) when another tab is sending it. Without Web Locks, just runs it.
 */
async function whileSending(
  roomId: string,
  clientId: string,
  work: () => Promise<void>,
): Promise<boolean> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  let tell = (_here: boolean) => {};
  sendsHere.set(clientId, new Promise((resolve) => (tell = resolve)));
  const send = async () => {
    const wasKept = kept.has(clientId);
    await catchUp(roomId, clientId);
    tell(true);
    // Sent from another tab meanwhile (it is no longer kept): it arrives
    // through the chat; nothing to send here.
    if (!wasKept || find(roomId, clientId)) await work();
    return true;
  };
  try {
    if (!locks) return await send();
    return await locks.request(
      sendLock(clientId),
      { ifAvailable: true },
      (lock) => (lock ? send() : false),
    );
  } finally {
    tell(false);
    sendsHere.delete(clientId);
  }
}

/**
 * Takes over what another tab made of a message: gone when it was sent or
 * discarded there, and one for later with its text and time of now.
 */
async function catchUp(roomId: string, clientId: string) {
  if (!kept.has(clientId)) return;
  const row = await readOutgoing(clientId);
  if (row === null) void remove(roomId, clientId);
  else if (row && find(roomId, clientId)?.schedule) {
    kept.set(clientId, row);
    const { body, mentions, mentionAll, schedule } =
      row as unknown as OutgoingMessage;
    update(roomId, clientId, { body, mentions, mentionAll, schedule });
  }
}

/** In the shape of the server's refusals: its words are shown as they are. */
const SENT_ELSEWHERE: ApiError = {
  status: 409,
  code: "CHAT_SENT_ELSEWHERE",
  message: "Its files go up in another tab. Change it there.",
};

/**
 * Changes or takes back a message for later. Not while another tab puts its
 * files up: that tab would go on with the message as it knows it.
 */
export async function whileOurs<T>(
  roomId: string,
  clientId: string,
  work: () => Promise<T>,
): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if ((await sendsHere.get(clientId)) || !locks || !kept.has(clientId))
    return work();
  return locks.request(
    sendLock(clientId),
    { ifAvailable: true },
    async (lock) => {
      if (!lock) {
        throw SENT_ELSEWHERE;
      }
      await catchUp(roomId, clientId);
      return work();
    },
  );
}

/**
 * Your chat with the Veo Agent. A report there goes to the team even when a
 * file cannot; in other chats the message waits for all of its files.
 */
async function isVeoAgentRoom(client: QueryClient, roomId: string) {
  const info = await client
    .ensureQueryData({
      queryKey: veoAgentKeys.info(),
      queryFn: () => veoAgentService.getInfo(),
    })
    .catch(() => null);
  return info?.roomId === roomId;
}

/** Sends one message: files first, then the message with their ids. */
async function sendOne(
  client: QueryClient,
  viewerId: string | null,
  roomId: string,
  next: OutgoingMessage,
  quoted: number | null,
) {
  next = find(roomId, next.clientId) ?? next;
  const handover = await photoHandover(next);
  for (let attempt = 1; ; attempt += 1) {
    const attachments: ChatAttachment[] = [];
    const leftOut: string[] = [];
    // Files on their way up: the page is not reloaded under them.
    const release = next.files.length > 0 ? holdPageReload() : undefined;
    try {
      await whileHeld(roomId, next, async () => {
        for (const file of next.files) {
          // Deleted or changed meanwhile: its other files need not go up.
          if (next.schedule && !find(roomId, next.clientId)) return;
          try {
            attachments.push(await uploadFile(roomId, next, file));
          } catch (error) {
            const goesWithout =
              !next.schedule &&
              !isConnectionError(error) &&
              !isOtherAccount(error) &&
              Boolean(next.body.trim()) &&
              (await isVeoAgentRoom(client, roomId));
            if (!goesWithout) throw error;
            leftOut.push(file.name);
          }
        }
      });
    } catch (error) {
      if (
        next.schedule?.edit &&
        getApiError(error).code === "CHAT_SCHEDULED_GONE"
      ) {
        await leftBehind(client, roomId, next.clientId);
        return;
      }
      throw error;
    } finally {
      release?.();
    }
    const note =
      leftOut.length > 0 ? `\n\n[Not attached: ${leftOut.join(", ")}]` : "";
    const keepPhotos = handOverPhotos(next, handover);
    // Deleted (discarded) while its files went up: not sent after all. One
    // for later may also have another text or time by now, or go at once.
    const now = find(roomId, next.clientId);
    if (!now) return;
    next = now;
    try {
      if (next.schedule) {
        const ids = attachments.map((a) => a.id);
        const done = await saveForLater(client, roomId, next, ids, quoted);
        if (done === "saved") return;
        // From here on it is a message like any other (a retry too), with
        // the words it has by now.
        update(roomId, next.clientId, { schedule: null });
        next = find(roomId, next.clientId) ?? next;
        save(next);
      }
      const { message } = await chatService.send(
        roomId,
        {
          clientId: next.clientId,
          // Said in the message itself, so the learner and the team both see it.
          body:
            next.body.length + note.length <= CHAT_BODY_MAX_CHARS
              ? next.body + note
              : next.body,
          ...(quoted ? { replyToSeq: quoted } : {}),
          ...(quoted && next.replyTo?.roomId
            ? { replyToRoomId: next.replyTo.roomId }
            : {}),
          ...(next.mentions.length > 0 ? { mentions: next.mentions } : {}),
          ...(next.mentionAll ? { mentionAll: true } : {}),
          ...(next.fromPage ? { fromPage: next.fromPage } : {}),
          ...(attachments.length > 0
            ? { attachmentIds: attachments.map((a) => a.id) }
            : {}),
        },
        next.account,
      );
      sentSeqs.set(next.clientId, message.seq);
      // Not after a sign-out meanwhile (this tab's queue was emptied).
      if (outbox.get(roomId)?.some((m) => m.clientId === next.clientId)) {
        keepPhotos();
      }
      markRequestPending(client, roomId, viewerId);
      applyMessages(client, roomId, [message]);
      applyToRoomList(client, message, { viewerId, isNew: true, open: true });
      markRoomRead(client, roomId, message.seq);
      remove(roomId, next.clientId);
      if (getChatPrefs().sentSound) sentPop();
      return;
    } catch (error) {
      // An upload finished long ago (a message that waited more than a
      // day) is gone from the server: its files go up again, once.
      const code = getApiError(error).code;
      if (
        attempt === 1 &&
        attachments.length > 0 &&
        (code === "CHAT_UPLOAD_NOT_READY" || code === "CHAT_UPLOAD_NOT_FOUND")
      ) {
        for (const file of next.files) {
          file.attachment = null;
          file.uploadId = undefined;
          file.storageUploadId = undefined;
          file.progress = 0;
        }
        continue;
      }
      throw error;
    }
  }
}

const turns = new Map<string, Promise<void>>();

/**
 * Changes to one waiting message, one after another: an answer that is slow
 * never puts back what a later change (or Undo) replaced.
 */
export function inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
  const run = (turns.get(id) ?? Promise.resolve()).then(work);
  const over = run.then(
    () => {},
    () => {},
  );
  turns.set(id, over);
  void over.then(() => {
    if (turns.get(id) === over) turns.delete(id);
  });
  return run;
}

/** While new files go up for a message that waits, it is held this often. */
const HOLD_EVERY_MS = (CHAT_SCHEDULED_HOLD_SECONDS / 2) * 1000;

/** Keeps a waiting message from going out while `work` adds files to it. */
async function whileHeld<T>(
  roomId: string,
  { account, clientId, schedule }: OutgoingMessage,
  work: () => Promise<T>,
): Promise<T> {
  const edit = schedule?.edit;
  if (!edit) return work();
  const hold = () =>
    inTurn(edit.id, async () => {
      if (!find(roomId, clientId)) return;
      await chatService.updateScheduled(edit.id, { uploading: true }, account);
    });
  await hold();
  const timer = setInterval(() => {
    // Taken back: nothing is added any more, so it goes at its time.
    if (find(roomId, clientId)) void hold().catch(() => {});
    else clearInterval(timer);
  }, HOLD_EVERY_MS);
  try {
    return await work();
  } finally {
    clearInterval(timer);
  }
}

/**
 * New files for a message that no longer waits: it went out without them, or
 * was deleted on another device. They are let go, and their sender hears it.
 */
async function leftBehind(
  client: QueryClient,
  roomId: string,
  clientId: string,
) {
  const wanted = Boolean(find(roomId, clientId));
  remove(roomId, clientId);
  void client.invalidateQueries({ queryKey: chatKeys.scheduled() });
  // Not "without them": the answer that they were added may have been lost.
  if (wanted) await tell("It no longer waits, check the chat for its files");
}

async function tell(text: string) {
  const { showScheduleNote } =
    await import("../../chat/schedule/scheduleNote.store");
  showScheduleNote({ icon: "clock", text });
}

/** The same for new files that did not go up, once the list is here. */
export function dropLeftBehind(
  client: QueryClient,
  waiting: readonly { id: string }[],
  /** Those that were here when the list was asked for: it is about them. */
  before: readonly { clientId: string }[],
) {
  for (const { roomId, clientId, status, schedule } of scheduled) {
    const id = schedule?.edit?.id;
    if (!before.some((one) => one.clientId === clientId)) continue;
    if (status === "failed" && id && !waiting.some((one) => one.id === id)) {
      void leftBehind(client, roomId, clientId);
    }
  }
}

/**
 * A message for later whose files are up: from here it waits on the server.
 * `send`: its time passed while the files went up, so it goes out now, with
 * the same client id.
 */
async function saveForLater(
  client: QueryClient,
  roomId: string,
  next: OutgoingMessage,
  attachmentIds: string[],
  quoted: number | null,
): Promise<"saved" | "send"> {
  const { sendAt, edit, asked } = next.schedule!;
  const wanted = () => find(roomId, next.clientId);
  // Between the last look at what is wanted and `remove` nothing is waited
  // for: a change or Undo finds the message here, or in the list.
  const done = (put?: ChatScheduledMessage) => {
    // Not in the list of another account that signed in meanwhile.
    if (put && next.account === lastViewer) applyScheduled(client, { put });
    remove(roomId, next.clientId);
    void client.invalidateQueries({ queryKey: chatKeys.scheduled() });
    return "saved" as const;
  };
  if (edit) {
    return inTurn(edit.id, async () => {
      // Undone or changed again while it waited for its turn.
      if (!wanted()) return "saved";
      try {
        const { scheduled: one } = await chatService.updateScheduled(
          edit.id,
          {
            ...(edit.sameText ? {} : { body: next.body }),
            attachmentIds: [...edit.keepIds, ...attachmentIds],
            uploading: false,
          },
          next.account,
        );
        if (!wanted()?.schedule?.edit?.thenSend) return done(one);
        await chatService.sendScheduledNow(edit.id, next.account);
        return done();
      } catch (error) {
        if (getApiError(error).code !== "CHAT_SCHEDULED_GONE") throw error;
        await leftBehind(client, roomId, next.clientId);
        return "saved";
      }
    });
  }

  let one: ChatScheduledMessage;
  update(roomId, next.clientId, { schedule: { sendAt, asked: asked ?? {} } });
  save(wanted());
  try {
    ({ scheduled: one } = await chatService.schedule(
      {
        clientId: next.clientId,
        roomId,
        sendAt,
        body: next.body,
        ...(quoted ? { replyToSeq: quoted } : {}),
        ...(quoted && next.replyTo?.roomId
          ? { replyToRoomId: next.replyTo.roomId }
          : {}),
        ...(next.mentions.length > 0 ? { mentions: next.mentions } : {}),
        ...(next.mentionAll ? { mentionAll: true } : {}),
        attachmentIds,
      },
      next.account,
    ));
  } catch (error) {
    const { code, status } = getApiError(error);
    // Sent, or deleted on another device.
    if (code === "CHAT_SCHEDULED_GONE") return done();
    const now = wanted();
    // Refused: the server has nothing of it. After a lost answer only when it
    // looked, which it does after these three (not allowed, too many at once,
    // someone else signed in).
    const schedule = now?.schedule && { sendAt: now.schedule.sendAt };
    if (
      schedule &&
      (asked
        ? isFinalRefusal(status) && status !== 403 && !isOtherAccount(error)
        : isClientError(error))
    ) {
      update(roomId, next.clientId, { schedule });
      save(wanted());
    }
    if (code === "CHAT_SCHEDULE_TIME_OVER") {
      if (!now) return "saved";
      // Moved to a later time meanwhile: that one counts.
      return schedule &&
        schedule.sendAt !== sendAt &&
        +new Date(schedule.sendAt) > Date.now()
        ? saveForLater(
            client,
            roomId,
            { ...now, schedule },
            attachmentIds,
            quoted,
          )
        : "send";
    }
    throw error;
  }
  // Undone or changed since it was first asked: the server hears it. For the
  // rest its copy counts, which can be newer when an answer was lost and it
  // was changed on another device since.
  try {
    for (;;) {
      const now = wanted();
      if (!now) {
        await chatService.deleteScheduled(one.id, next.account);
        return done();
      }
      const { asked: changed, sendAt: at = one.sendAt } = now.schedule ?? {};
      const { mentions, mentionAll } = now;
      const body =
        changed?.body && now.body !== one.body
          ? { body: now.body, mentions, mentionAll }
          : {};
      const over = changed?.sendAt && +new Date(at) <= Date.now();
      const time =
        changed?.sendAt && !over && +new Date(at) !== +new Date(one.sendAt)
          ? { sendAt: at }
          : {};
      const patch = { ...body, ...time };
      if (Object.keys(patch).length > 0) {
        const { scheduled } = await chatService.updateScheduled(
          one.id,
          patch,
          next.account,
        );
        one = { ...scheduled, ...body };
      } else if (over) {
        await chatService.sendScheduledNow(one.id, next.account);
        return done();
      } else return done(one);
    }
  } catch (error) {
    if (getApiError(error).code === "CHAT_SCHEDULED_GONE") return done();
    if (isConnectionError(error) || isOtherAccount(error)) throw error;
    // Refused: it waits there as it was, and its sender hears why.
    await tell(sendErrorText(error));
    return done(one);
  }
}

/** Both queues of a chat: what goes now, and what waits for its time. */
function deliver(client: QueryClient, viewerId: string | null, roomId: string) {
  void deliverQueue(client, viewerId, roomId, false);
  // On its own: a big file for tomorrow never holds up what is sent now.
  void deliverQueue(client, viewerId, roomId, true);
}

async function deliverQueue(
  client: QueryClient,
  viewerId: string | null,
  roomId: string,
  later: boolean,
) {
  const queue = later ? `${roomId}:later` : roomId;
  const isMine = (message: OutgoingMessage) =>
    message.status === "sending" &&
    Boolean(message.schedule) === later &&
    !inFlight.has(message.clientId);
  if (running.has(queue)) return;
  running.add(queue);
  /** Failed messages sent again ahead of a reply to them, this round. */
  const retriedFirst = new Set<string>();
  try {
    for (;;) {
      // Only this account's own: never another person's, on a shared tab. A
      // screen that waited for an answer may still be the person's before.
      const next = outbox
        .get(roomId)
        ?.find(
          (m) => isMine(m) && m.account === viewerId && !hasLeft(viewerId),
        );
      if (!next) break;
      try {
        const quoted = next.replyTo ? replySeq(roomId, next.replyTo) : null;
        const first = next.replyTo?.clientId;
        if (quoted === "waiting" && (later || (first && inFlight.has(first)))) {
          // The chat's other queue is sending that one: looked at again soon.
          update(roomId, next.clientId, { status: "waiting" });
          wakeLater();
          continue;
        }
        if (quoted === "waiting") {
          // The message it replies to did not go (it failed): that one is
          // sent again first, once, then this one follows it.
          if (first && !retriedFirst.has(first)) {
            retriedFirst.add(first);
            update(roomId, first, {
              status: "sending",
              error: null,
              errorCode: null,
            });
            continue;
          }
          throw new Error(
            "Not sent: the message you replied to didn’t send. Tap Retry.",
          );
        }
        const sending = whileSending(roomId, next.clientId, () =>
          sendOne(client, viewerId, roomId, next, quoted),
        ).finally(() => inFlight.delete(next.clientId));
        inFlight.set(next.clientId, sending);
        const sentHere = await sending;
        if (!sentHere) {
          // Another tab of this browser is sending it: this tab waits, with
          // the chat's later ones (kept in order), and looks again later.
          for (const message of outbox.get(roomId) ?? []) {
            if (isMine(message)) {
              update(roomId, message.clientId, {
                status: "waiting",
                error: null,
              });
            }
          }
          wakeLater();
          break;
        }
      } catch (error) {
        if (isConnectionError(error) || isOtherAccount(error)) {
          // This one and every later one of the chat wait together, so
          // they still arrive in the order they were sent.
          for (const message of outbox.get(roomId) ?? []) {
            if (!isMine(message) && message.clientId !== next.clientId)
              continue;
            update(roomId, message.clientId, {
              status: "waiting",
              error: null,
              errorCode: null,
            });
            save(find(roomId, message.clientId));
          }
          wakeLater();
          break;
        }
        const code = getApiError(error).code;
        const storageCode = isStorageErrorCode(code) ? code : null;
        // Fresh numbers (and any request already sent) for its notice.
        if (storageCode) {
          void client.invalidateQueries({ queryKey: storageKeys.mine() });
        }
        update(roomId, next.clientId, {
          status: "failed",
          error: sendErrorText(error),
          errorCode: storageCode,
        });
        save(find(roomId, next.clientId));
      }
    }
  } finally {
    running.delete(queue);
  }
}

// ------------------------------------------------- waiting for a connection

let wakeTimer: ReturnType<typeof setTimeout> | null = null;
let wakeDelay = 5_000;
let wakeListening = false;

/** Sends every waiting message again (the connection may be back). */
function wake() {
  if (wakeTimer) clearTimeout(wakeTimer);
  wakeTimer = null;
  const client = lastClient;
  if (!client) return;
  for (const [roomId, list] of outbox) {
    let any = false;
    for (const message of list) {
      if (message.status !== "waiting") continue;
      any = true;
      update(roomId, message.clientId, { status: "sending" });
    }
    if (any) deliver(client, lastViewer, roomId);
  }
}

/**
 * Tries again later: when the browser says it is online, when the app is
 * looked at again, and every so often in between (a browser can say
 * "online" behind a dead connection).
 */
function wakeLater() {
  if (typeof window === "undefined") return;
  if (!wakeListening) {
    wakeListening = true;
    window.addEventListener("online", () => {
      wakeDelay = 5_000;
      wake();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") wake();
    });
  }
  if (wakeTimer) return;
  wakeTimer = setTimeout(wake, wakeDelay);
  wakeDelay = Math.min(wakeDelay * 2, 60_000);
}

// ------------------------------------------------------------ public calls

export async function enqueueMessage(
  client: QueryClient,
  viewerId: string | null,
  draft: Omit<
    OutgoingMessage,
    "clientId" | "account" | "status" | "error" | "createdAt"
  > & { clientId?: string },
  /**
   * Called once when the message is kept on this device, or is delivered or
   * discarded without having been: what it was made from can then go.
   */
  onSafe?: () => void,
) {
  const clientId = draft.clientId ?? crypto.randomUUID();
  // An answer came after the sign-out: nothing of theirs is kept or sent.
  if (hasLeft(viewerId)) return clientId;
  signedInAs(client, viewerId);
  const message: OutgoingMessage = {
    ...draft,
    clientId,
    account: viewerId,
    status: "sending",
    error: null,
    createdAt: new Date().toISOString(),
    fromPage:
      client.getQueryData<VeoAgentInfoResponse | null>(veoAgentKeys.info())
        ?.roomId === draft.roomId
        ? pageBeforeChat()
        : undefined,
    // Its sounds can be played in the list while they go up.
    ...(draft.schedule
      ? {
          files: draft.files.map((file) =>
            file.kind === "audio" && !file.previewUrl
              ? { ...file, previewUrl: URL.createObjectURL(file.file) }
              : file,
          ),
        }
      : {}),
  };
  // Already on its way in this tab: safe once that one is kept.
  if (find(draft.roomId, message.clientId)) {
    if (kept.has(message.clientId)) onSafe?.();
    else if (onSafe) {
      const first = safeListeners.get(message.clientId);
      safeListeners.set(message.clientId, () => {
        first?.();
        onSafe();
      });
    }
    return message.clientId;
  }
  if (onSafe) safeListeners.set(message.clientId, onSafe);
  outbox.set(draft.roomId, [...(outbox.get(draft.roomId) ?? []), message]);
  publish();
  // On the device first, then on its way: a tab closed from here on
  // sends it next time.
  if (viewerId) {
    const stored: StoredOutgoing = {
      clientId: message.clientId,
      account: viewerId,
      roomId: message.roomId,
      createdAt: message.createdAt,
      body: message.body,
      replyTo: message.replyTo,
      mentions: message.mentions,
      mentioned: message.mentioned ?? [],
      mentionAll: message.mentionAll,
      quality: message.quality ?? null,
      status: message.status,
      error: null,
      errorCode: null,
      schedule: message.schedule ?? null,
      files: message.files.map(storedFile),
    };
    const keeping = keepOutgoing(
      stored,
      message.files.map((file) => ({
        localId: file.localId,
        blob: file.original ?? file.file,
      })),
    ).catch(() => false);
    // A slow or refused database never holds the message back.
    const done = await Promise.race([
      keeping,
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 2_000)),
    ]);
    if (done) {
      kept.set(message.clientId, stored);
      nowSafe(message.clientId);
    } else
      void keeping.then((late) => {
        // Kept after all, but later than the wait above; still useful.
        if (late) {
          kept.set(message.clientId, stored);
          nowSafe(message.clientId);
          save(find(message.roomId, message.clientId));
        }
      });
  }
  deliver(client, viewerId, draft.roomId);
  return message.clientId;
}

/** "Not sent. Tap to retry" — same client id, so never sent twice. */
export function retryMessage(
  client: QueryClient,
  viewerId: string | null,
  roomId: string,
  clientId: string,
) {
  signedInAs(client, viewerId);
  update(roomId, clientId, { status: "sending", error: null, errorCode: null });
  save(find(roomId, clientId));
  deliver(client, viewerId, roomId);
}

export function discardMessage(roomId: string, clientId: string) {
  return remove(roomId, clientId);
}

/** Waits for the answer when the server is being asked to save this one. */
export async function saveAnswered(roomId: string, clientId: string) {
  // Not while its files still go up: the server knows nothing of it then.
  if (!find(roomId, clientId)?.schedule?.asked) return;
  // A failure is told by the queue; what counts here is that it is over.
  await inFlight.get(clientId)?.catch(() => {});
}

/** Who is still mentioned once the message says `body`. */
export function mentionsLeft(message: OutgoingMessage, body: string) {
  return {
    mentions: message.mentions.filter((id) =>
      message.mentioned?.some(
        (one) => one.id === id && body.includes(`@${one.name}`),
      ),
    ),
    mentionAll: message.mentionAll && /(^|\s)@everyone\b/.test(body),
  };
}

/**
 * Another text or time for a message for later whose files still go up;
 * `sendAt: null` sends it with the chat's other messages. False: it is not
 * here any more.
 */
export async function changeScheduledUpload(
  client: QueryClient,
  viewerId: string | null,
  message: OutgoingMessage,
  change: {
    body?: string;
    /** With an earlier `body` that comes back. */
    mentions?: string[];
    mentionAll?: boolean;
    sendAt?: string | null;
    thenSend?: boolean;
  },
) {
  const { roomId, clientId } = message;
  const before = await whileOurs(roomId, clientId, async () => {
    const now = find(roomId, clientId);
    if (!now?.schedule) return null;
    const body = change.body ?? now.body;
    const { asked, edit } = now.schedule;
    update(roomId, clientId, {
      body,
      ...mentionsLeft(now, body),
      // An earlier text that comes back has those of then.
      ...(change.mentions ? { mentions: change.mentions } : {}),
      ...(change.mentionAll ? { mentionAll: true } : {}),
      schedule:
        change.sendAt === null && !asked
          ? null
          : {
              sendAt:
                change.sendAt === null
                  ? // The server may have it: it is sent from there.
                    new Date().toISOString()
                  : (change.sendAt ?? now.schedule.sendAt),
              ...(asked
                ? {
                    asked: {
                      ...asked,
                      ...(body !== now.body ? { body: true } : {}),
                      ...(change.sendAt !== undefined ? { sendAt: true } : {}),
                    },
                  }
                : {}),
              ...(edit
                ? {
                    edit: {
                      ...edit,
                      ...(change.thenSend ? { thenSend: true } : {}),
                    },
                  }
                : {}),
            },
    });
    await save(find(roomId, clientId));
    return now;
  });
  if (!before) return false;
  if (before.status === "failed") {
    retryMessage(client, viewerId, roomId, clientId);
  } else deliver(client, viewerId, roomId);
  return true;
}

let resuming: Promise<void> | null = null;

/**
 * The account's messages kept on this device that are not on their way in
 * this tab: brought back on screen and sent (a closed tab, a reload, a
 * laptop that slept). Failed ones come back failed, with Retry.
 */
export function resumeOutbox(client: QueryClient, viewerId: string) {
  signedInAs(client, viewerId);
  resuming ??= (async () => {
    forgetIfAgreed();
    const rooms = new Set<string>();
    for (const { message: stored, files } of await listOutgoing(viewerId)) {
      if (find(stored.roomId, stored.clientId)) continue;
      const storedFiles = (stored.files as StoredFile[] | undefined) ?? [];
      let unreadable = false;
      const outgoingFiles: OutgoingFile[] = storedFiles.map((meta) => {
        const blob = files.get(meta.localId) ?? null;
        if (!blob && !meta.attachment) unreadable = true;
        const bytes = blob ?? new Blob([], { type: meta.mimeType });
        return {
          ...meta,
          width: meta.width,
          height: meta.height,
          file: bytes,
          previewUrl:
            blob && meta.kind !== "file" ? URL.createObjectURL(blob) : null,
          progress: meta.attachment ? 1 : 0,
          attachment: meta.attachment ?? null,
        };
      });
      const wasFailed = stored.status === "failed";
      const message: OutgoingMessage = {
        clientId: stored.clientId,
        account: viewerId,
        roomId: stored.roomId,
        body: String(stored.body ?? ""),
        replyTo: (stored.replyTo as OutgoingMessage["replyTo"]) ?? null,
        mentions: (stored.mentions as string[]) ?? [],
        mentioned: (stored.mentioned as OutgoingMessage["mentioned"]) ?? [],
        mentionAll: Boolean(stored.mentionAll),
        files: outgoingFiles,
        ...(stored.quality ? { quality: stored.quality as SendQuality } : {}),
        status: unreadable || wasFailed ? "failed" : "sending",
        error: unreadable
          ? "This file can’t be read any more. Discard it and pick it again."
          : wasFailed
            ? ((stored.error as string | null) ?? "Not sent.")
            : null,
        errorCode: (stored.errorCode as StorageErrorCode | null) ?? null,
        schedule: (stored.schedule as OutgoingMessage["schedule"]) ?? null,
        createdAt: stored.createdAt,
      };
      kept.set(stored.clientId, stored);
      const list = [...(outbox.get(stored.roomId) ?? []), message].sort(
        (a, b) => a.createdAt.localeCompare(b.createdAt),
      );
      outbox.set(stored.roomId, list);
      if (message.status === "sending") rooms.add(stored.roomId);
    }
    publish();
    for (const roomId of rooms) deliver(client, viewerId, roomId);
  })().finally(() => {
    resuming = null;
  });
  return resuming;
}
