import { useSyncExternalStore } from "react";

import {
  CHAT_ACCOUNT_HEADER,
  CHAT_OTHER_ACCOUNT,
} from "@veolms/contracts/chat-account";
import { api } from "../lib/api-client";
import { getApiError, isNetworkFailure, type ApiError } from "../lib/api-error";
import { dropOutgoingOfOthers } from "../lib/chatOutboxDb";
import { holdPageReloadWhile } from "../lib/chunk-reload";
import {
  getConnectionState,
  isOffline,
  onBackOnline,
  subscribeConnection,
  testConnection,
} from "../lib/connection";
import { queryClient } from "../lib/query-client";
import {
  dropAction,
  isActionKept,
  keepAction,
  listActions,
  type WaitingAction,
} from "../lib/waitingActionsDb";
import { authStore } from "../store/auth.store";
import type {
  InteractionAttachmentPatch,
  LocalComposerAttachment,
} from "./learning-interactions/attachment-model";

/**
 * Sends what a learner did, now or when there is internet again.
 *
 * As Chat's outbox does it for messages: an action is kept on the device
 * first (lib/waitingActionsDb.ts), then sent, one tab at a time, in order
 * within its lane. Without internet it waits, also when the browser is
 * closed meanwhile, and goes when the app is open with internet. It counts
 * as done only once the server has said so: until then `runAction` has not
 * answered. The server knows an action sent twice by its id, or it asks for
 * a state ("saved"), which twice is the same as once.
 */

export type NewAction = Omit<WaitingAction, "id" | "account" | "at"> & {
  id?: string;
};

type OnFile = (fileId: string, patch: InteractionAttachmentPatch) => void;

interface Waiter {
  resolve: (data: unknown) => void;
  reject: (error: unknown) => void;
}

interface Known extends WaitingAction {
  /** On this device's disk; one that is not lives only in this tab. */
  onDisk: boolean;
  /** Still being written there: not said to wait before the app may close. */
  isWriting: boolean;
  waiters: Waiter[];
  onFile?: OnFile;
  /** Brought back from the disk: no screen knows it was still to be sent. */
  resumed: boolean;
  /** Tried without success, or not tried because there is no internet. */
  waiting: boolean;
}

const TIMEOUT_MS = 30_000;
/** Tries while the internet works, before the one who asked is told. */
const TRIES = 3;
const RETRY_MS = [500, 1_500];
const CANCELED = { status: 0, code: "ERR_CANCELED", message: "canceled" };
const WAKE_MS = [5_000, 15_000, 30_000, 60_000];

const known = new Map<string, Known>();
let account: string | null = null;
let last = 0;
let wakeTimer: ReturnType<typeof setTimeout> | undefined;
let wakes = 0;

const channel =
  typeof BroadcastChannel === "undefined"
    ? null
    : new BroadcastChannel("veolms-waiting-actions");

// ---- What the screen shows ----

let snapshot: readonly WaitingAction[] = [];
const listeners = new Set<() => void>();

function publish() {
  snapshot = [...known.values()]
    .filter((action) => !action.isWriting && (action.waiting || action.refused))
    .sort((a, b) => a.at - b.at);
  for (const listener of listeners) listener();
}

export function subscribeWaitingActions(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const NOTHING: readonly WaitingAction[] = [];

/** The actions that wait or were refused, oldest first. */
export const useWaitingActions = () =>
  useSyncExternalStore(
    subscribeWaitingActions,
    () => snapshot,
    () => NOTHING,
  );

/** Whether the entry with this client or server id waits to be sent. */
export const isEntryWaiting = (id: string | undefined) =>
  Boolean(id) &&
  snapshot.some(
    ({ refused, written }) =>
      !refused && (written?.clientId === id || written?.noteId === id),
  );

export const useIsWaiting = (id: string | undefined) =>
  useSyncExternalStore(
    subscribeWaitingActions,
    () => isEntryWaiting(id),
    () => false,
  );

/** Whether one with this key is not done yet: being sent, or waiting. */
export const isActionPending = (key: string) =>
  [...known.values()].some((action) => action.key === key && !action.refused);

// ---- The list ----

function signedInAs(userId: string | null) {
  if (userId === account) return;
  // Another person: nothing of the last one stays in this tab.
  account = userId;
  known.clear();
  clearTimeout(wakeTimer);
  publish();
}

/** Only what belongs on the disk: no functions, no state of this tab. */
function toKeep({
  onDisk: _onDisk,
  isWriting: _isWriting,
  waiters: _waiters,
  onFile: _onFile,
  resumed: _resumed,
  waiting: _waiting,
  ...kept
}: Known): WaitingAction {
  return kept;
}

function forget(action: Known) {
  known.delete(action.id);
  publish();
}

// One not on disk is only in this tab: the app does not reload itself.
holdPageReloadWhile(() =>
  [...known.values()].some((action) => !action.onDisk && !action.refused),
);

channel?.addEventListener("message", ({ data }: MessageEvent) => {
  const { sent, answer } = data as { sent: WaitingAction; answer: unknown };
  for (const action of [...known.values()]) {
    const isIt =
      action.id === sent.id ||
      // Or an earlier choice about the same thing: this one took its place.
      (action.key !== undefined &&
        action.key === sent.key &&
        action.account === sent.account &&
        action.at <= sent.at);
    if (!isIt) continue;
    forget(action);
    for (const waiter of action.waiters) waiter.resolve(answer);
  }
});

/**
 * Does an action and answers as the server does, whenever that is. Refused
 * only when the server will not have it, or the internet works and it still
 * fails. Something written that was refused stays on the device: whoever
 * puts the words back in front of the learner calls `discardAction`.
 */
export async function runAction<T>(
  input: NewAction,
  onFile?: OnFile,
): Promise<T> {
  const userId = authStore.getState().user?.id;
  if (!userId) {
    return send(
      { ...input, id: "", account: "", at: Date.now() },
      onFile,
    ) as Promise<T>;
  }
  signedInAs(userId);

  const already = input.id ? known.get(input.id) : undefined;
  last = Math.max(Date.now(), last + 1);
  const action: Known = already ?? {
    ...input,
    id: input.id ?? crypto.randomUUID(),
    account: userId,
    at: last,
    onDisk: false,
    isWriting: true,
    waiters: [],
    resumed: false,
    waiting: isOffline(),
  };
  action.onFile = onFile;
  const answer = new Promise<T>((resolve, reject) => {
    action.waiters.push({ resolve: resolve as Waiter["resolve"], reject });
  });

  if (!already) {
    const replaced = [...known.values()].filter(
      (other) => action.key !== undefined && other.key === action.key,
    );
    for (const other of replaced) {
      // Whoever waits for the earlier one gets this one's answer.
      action.waiters.unshift(...other.waiters.splice(0));
      known.delete(other.id);
    }
    known.set(action.id, action);
    publish();
    action.onDisk = await keepAction(toKeep(action));
    action.isWriting = false;
    publish();
    // Signed out while it was being written.
    if (account !== userId) void dropAction(action.id);
  } else {
    delete action.refused;
  }
  void sendLane(action.lane);
  return answer;
}

/** Deletes one for good: its words are back with the learner, or not wanted. */
export async function discardAction(id: string): Promise<void> {
  const action = known.get(id);
  if (action) forget(action);
  await dropAction(id);
}

/** Tries a refused one again. */
export function retryAction(id: string): void {
  const action = known.get(id);
  if (!action) return;
  delete action.refused;
  action.waiting = true;
  publish();
  void sendLane(action.lane);
}

/** What is kept for this account: brought back, and sent. */
export async function resumeWaitingActions(): Promise<void> {
  const userId = authStore.getState().user?.id;
  if (!userId) return;
  signedInAs(userId);
  void dropOutgoingOfOthers(userId);
  const kept = await listActions(userId);
  if (account !== userId) return;
  for (const action of kept) {
    if (known.has(action.id)) continue;
    last = Math.max(last, action.at);
    known.set(action.id, {
      ...action,
      onDisk: true,
      isWriting: false,
      waiters: [],
      resumed: true,
      waiting: true,
    });
  }
  publish();
  sendAll();
}

/** What waits of something written, to show it where it belongs. */
export const waitingWritten = (
  belongs: (written: NonNullable<WaitingAction["written"]>) => boolean,
): WaitingAction[] =>
  [...known.values()].filter(
    (action) => action.written && !action.refused && belongs(action.written),
  );

// ---- Sending ----

function sendAll() {
  for (const lane of new Set([...known.values()].map(({ lane }) => lane))) {
    void sendLane(lane);
  }
}

function wakeLater() {
  clearTimeout(wakeTimer);
  wakeTimer = setTimeout(
    () => {
      wakes += 1;
      if (!isOffline()) sendAll();
      // Offline, the connection's return wakes the list.
    },
    WAKE_MS[Math.min(wakes, WAKE_MS.length - 1)],
  );
}

const running = new Set<string>();

async function sendLane(lane: string): Promise<void> {
  if (running.has(lane)) return;
  running.add(lane);
  let done = false;
  try {
    // One tab at a time: another one may have the same list open.
    const turn = async () => {
      done = await sendInOrder(lane);
    };
    if (typeof navigator !== "undefined" && navigator.locks) {
      await navigator.locks.request(`veolms-waiting:${lane}`, turn);
    } else {
      await turn();
    }
  } finally {
    running.delete(lane);
  }
  // Added as the turn ended.
  if (done && next(lane)) await sendLane(lane);
}

const next = (lane: string) =>
  [...known.values()]
    .filter((action) => action.lane === lane && !action.refused)
    .sort((a, b) => a.at - b.at)[0];

/** False when the lane has to wait: what comes after waits with it. */
async function sendInOrder(lane: string): Promise<boolean> {
  for (let action = next(lane); action; action = next(lane)) {
    if (await sendOne(action)) continue;
    for (const other of known.values()) {
      if (other.lane === lane) other.waiting = true;
    }
    publish();
    wakeLater();
    return false;
  }
  return true;
}

/**
 * No longer on the disk: another tab sent it, or a later choice made there
 * took its place. Whoever waits for it here gets that one's answer.
 */
async function leaveToOther(action: Known) {
  const newer = (await listActions(action.account)).find(
    ({ key }) => key !== undefined && key === action.key,
  );
  if (known.get(action.id) !== action) return;
  if (newer) {
    const taken = known.get(newer.id) ?? {
      ...newer,
      onDisk: true,
      isWriting: false,
      waiters: [],
      resumed: true,
      waiting: action.waiting,
    };
    taken.waiters.push(...action.waiters.splice(0));
    known.set(newer.id, taken);
  } else if (action.waiters.length > 0) {
    // Sent there: the answer is on its way to this tab.
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    if (known.get(action.id) !== action) return;
    refreshSoon();
    for (const waiter of action.waiters.splice(0)) waiter.reject(CANCELED);
  }
  forget(action);
}

/** Sends one. False when the lane has to wait. */
async function sendOne(action: Known): Promise<boolean> {
  const owner = account;
  const stopped = () => account !== owner || !known.has(action.id);
  for (let tries = 1; ; tries += 1) {
    // Something new whose answer is waited for is sent again, which changes
    // nothing. A choice is not: a later one may have been sent meanwhile.
    if (
      action.onDisk &&
      (action.waiters.length === 0 || action.key !== undefined) &&
      !(await isActionKept(action.id))
    ) {
      await leaveToOther(action);
      return true;
    }
    if (stopped()) return true;
    try {
      const answer = await send(action, action.onFile);
      await dropAction(action.id);
      wakes = 0;
      const { id, key, account: by, at } = action;
      channel?.postMessage({ sent: { id, key, account: by, at }, answer });
      if (known.get(id) === action) forget(action);
      if (action.resumed && account === owner) refreshSoon();
      for (const waiter of action.waiters) waiter.resolve(answer);
      return true;
    } catch (caught) {
      const error = getApiError(caught);
      // The session ended while it was being sent: the words go back to
      // whoever wrote them. One that waited for internet stays kept for when
      // the same learner is signed in again.
      const signedOut = error.status === 401;
      if (
        action.waiters.length > 0 &&
        (signedOut ? !action.waiting : account !== owner)
      ) {
        refuse(action, error);
        return true;
      }
      if (stopped()) return true;
      // It waits for the one who did it; this tab asks who is signed in.
      if (error.code === CHAT_OTHER_ACCOUNT) return false;
      if (!mayWorkLater(caught, error)) {
        refuse(action, error);
        return true;
      }
      await testConnection();
      if (stopped()) return true;
      const online = getConnectionState() === "online" && error.status !== 401;
      if (online && action.waiters.length > 0 && tries >= TRIES) {
        refuse(action, error);
        return true;
      }
      if (!online || tries >= TRIES) return false;
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS[tries - 1]));
    }
  }
}

function refuse(action: Known, error: ApiError) {
  action.waiting = false;
  if (action.written) {
    action.refused = error.message;
    if (action.onDisk) void keepAction(toKeep(action));
    publish();
  } else {
    void dropAction(action.id);
    forget(action);
    if (action.resumed) refreshSoon();
  }
  for (const waiter of action.waiters.splice(0)) waiter.reject(error);
}

/** Not the server's "no": no internet, no answer, too busy, signed out. */
function mayWorkLater(caught: unknown, { status, code }: ApiError): boolean {
  return (
    isNetworkFailure(caught) ||
    code === "ERR_CANCELED" ||
    code === "ECONNABORTED" ||
    [401, 408, 425, 429, 502, 503, 504].includes(status)
  );
}

/** Given up on when the internet goes, or after a while without an answer. */
async function send(
  {
    account: by,
    at,
    method,
    path,
    body,
    headers,
    files = [],
    written,
    tellsAge,
  }: WaitingAction,
  onFile?: OnFile,
): Promise<unknown> {
  const lost = new AbortController();
  const giveUp = () => {
    if (isOffline()) lost.abort();
  };
  giveUp();
  const unsubscribe = subscribeConnection(giveUp);
  try {
    const attachmentIds = await Promise.race([
      uploadFiles(files, by, written, onFile),
      new Promise<never>((_resolve, reject) => {
        const gone = () => reject(CANCELED);
        if (lost.signal.aborted) gone();
        lost.signal.addEventListener("abort", gone);
      }),
    ]);
    // Somebody else signed in while the files went up: never sent as them.
    if (by && by !== account) throw CANCELED;
    const sent =
      attachmentIds.length > 0
        ? {
            ...body,
            attachmentIds: [
              ...((body?.attachmentIds as string[] | undefined) ?? []),
              ...attachmentIds,
            ],
          }
        : tellsAge
          ? { ...body, ageMs: Math.max(0, Date.now() - at) }
          : body;
    const config = {
      // Another tab may have signed somebody else in: the server refuses.
      headers: by ? { ...headers, [CHAT_ACCOUNT_HEADER]: by } : headers,
      signal: lost.signal,
      timeout: TIMEOUT_MS,
    };
    if (method === "POST") return await api.post(path, sent, config);
    if (method === "PUT") return await api.put(path, sent, config);
    if (method === "PATCH") return await api.patch(path, sent, config);
    return await api.delete(path, config);
  } finally {
    unsubscribe();
  }
}

async function uploadFiles(
  files: readonly LocalComposerAttachment[],
  account: string,
  written: WaitingAction["written"],
  onFile: OnFile = () => undefined,
): Promise<string[]> {
  if (files.length === 0) return [];
  const { uploadInteractionAttachments } =
    await import("./learning-interactions/interaction-attachment-upload");
  const uploaded = await uploadInteractionAttachments(files, onFile, {
    courseId: written?.courseId ?? "",
    lessonId: written?.lessonId ?? "",
    account,
  });
  return uploaded.map(({ id }) => id);
}

let refreshing: ReturnType<typeof setTimeout> | undefined;

/** Sent with no screen waiting for the answer: what is shown is asked again. */
function refreshSoon() {
  clearTimeout(refreshing);
  refreshing = setTimeout(() => void queryClient.invalidateQueries(), 500);
}

if (typeof window !== "undefined") {
  onBackOnline(() => void resumeWaitingActions());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void resumeWaitingActions();
  });
  authStore.subscribe(() => {
    signedInAs(authStore.getState().user?.id ?? null);
  });
}
