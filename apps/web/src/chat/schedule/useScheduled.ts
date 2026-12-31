import type { ChatAttachment, ChatScheduledMessage } from "@veolms/contracts";
import { useQueryClient } from "@tanstack/react-query";

import { getApiError } from "../../lib/api-error";
import {
  changeScheduledUpload,
  discardMessage,
  enqueueMessage,
  findScheduled,
  inTurn,
  mentionsLeft,
  retryMessage,
  takeBackUpload,
  useChatRooms,
  useScheduledActions,
  useScheduledMessages,
  useScheduledUploads,
  type OutgoingFile,
  type OutgoingMessage,
} from "../../services/chat";
import { asAttachment } from "../outgoingAttachment";
import { showScheduleNote } from "./scheduleNote.store";
import { rememberChosen, sendsText } from "./scheduleTime";

type ScheduledRoom = ChatScheduledMessage["room"];

/** One message that waits: on the server, still going up, or both. */
export interface ScheduledItem {
  /** The same before and after the server has it; `id` changes then. */
  key: string;
  id: string;
  roomId: string;
  room: ScheduledRoom;
  body: string;
  mentions: string[];
  mentionAll: boolean;
  /** Its files on the server. */
  saved: ChatAttachment[];
  /** Its files still going up from this device. */
  going: OutgoingFile[];
  attachments: ChatAttachment[];
  sendAt: Date;
  /** Why it was not sent, in plain words. */
  problem: string | null;
  onServer: boolean;
  upload: OutgoingMessage | null;
}

const UNKNOWN_ROOM: ScheduledRoom = {
  title: "Chat",
  kind: "team",
  iconUrl: null,
  peer: null,
};

/** Everything that waits, in all chats, the soonest first. */
export function useScheduledItems() {
  const list = useScheduledMessages(true);
  const uploads = useScheduledUploads();
  const rooms = useChatRooms().data?.rooms;

  const failed = (upload?: OutgoingMessage) =>
    upload?.status === "failed"
      ? // Its menu says "Try again" where a message in a chat has Retry.
        (upload.error?.replace("tap Retry", "try again") ??
        "It could not be sent.")
      : null;
  const waiting: ScheduledItem[] = (list.data?.messages ?? []).map((one) => {
    const upload = uploads.find((u) => u.schedule?.edit?.id === one.id);
    const keep = upload?.schedule?.edit?.keepIds;
    const saved = keep
      ? one.attachments.filter((file) => keep.includes(file.id))
      : one.attachments;
    const going = upload?.files ?? [];
    return {
      key: one.clientId,
      id: one.id,
      roomId: one.roomId,
      room: one.room,
      body: upload && !upload.schedule?.edit?.sameText ? upload.body : one.body,
      mentions: one.mentions,
      mentionAll: one.mentionAll,
      saved,
      going,
      attachments: [...saved, ...going.map((file) => asAttachment(file))],
      sendAt: new Date(one.sendAt),
      problem: one.problem ?? failed(upload),
      onServer: true,
      upload: upload ?? null,
    };
  });
  const goingUp: ScheduledItem[] = uploads
    .filter((upload) => !upload.schedule?.edit)
    // The server has it already and this tab is about to hear so.
    .filter(
      (upload) =>
        !list.data?.messages.some((one) => one.clientId === upload.clientId),
    )
    .map((upload) => ({
      key: upload.clientId,
      id: upload.clientId,
      roomId: upload.roomId,
      room: rooms?.find((room) => room.id === upload.roomId) ?? UNKNOWN_ROOM,
      body: upload.body,
      mentions: upload.mentions,
      mentionAll: upload.mentionAll,
      saved: [],
      going: upload.files,
      attachments: upload.files.map((file) => asAttachment(file)),
      sendAt: new Date(upload.schedule!.sendAt),
      problem: failed(upload),
      onServer: false,
      upload,
    }));
  return {
    items: [...waiting, ...goingUp].sort((a, b) => +a.sendAt - +b.sendAt),
    limit: list.data?.limit ?? null,
    loading: list.isPending,
    error: list.isError && !list.data ? list.error : null,
    retry: () => void list.refetch(),
  };
}

/** What the edit view changed. */
export interface ScheduledChange {
  body: string;
  sendAt: Date;
  saved: ChatAttachment[];
  going: OutgoingFile[];
}

/** What can be done with a message that waits, each with its note. */
export function useScheduledChanges(viewerId: string | null) {
  const client = useQueryClient();
  const server = useScheduledActions();

  /** Runs one change; a refusal is told in the note, and nothing is claimed. */
  async function attempt(work: () => Promise<unknown>): Promise<boolean> {
    try {
      await work();
      return true;
    } catch (error) {
      showScheduleNote({ icon: "clock", text: getApiError(error).message });
      return false;
    }
  }

  /** The same message again, with a new number: it was let go before. */
  function queue(
    message: OutgoingMessage,
    change: Partial<OutgoingMessage> = {},
  ): string {
    const clientId = crypto.randomUUID();
    const next = { ...message, ...change, clientId };
    if (next.schedule) next.schedule = { ...next.schedule, asked: undefined };
    void enqueueMessage(client, viewerId, {
      ...next,
      files: next.files.map((file) => ({
        ...file,
        previewUrl: URL.createObjectURL(file.file),
      })),
    });
    return clientId;
  }
  const letGo = (message: OutgoingMessage) =>
    discardMessage(message.roomId, message.clientId);
  /**
   * The same, for one that is not on the server as far as is known here.
   * False when it could not be: a note says why.
   */
  async function takeBack(roomId: string, clientId: string) {
    let done = false;
    const answered = await attempt(async () => {
      done = await takeBackUpload(client, roomId, clientId);
    });
    if (answered && !done) {
      showScheduleNote({ icon: "check", text: "It was already sent" });
    }
    return done;
  }
  const change = (
    message: OutgoingMessage,
    next: Parameters<typeof changeScheduledUpload>[3],
  ) => changeScheduledUpload(client, viewerId, message, next);

  /**
   * The server's copy of a message this device sent up a moment ago. None:
   * it went out (or was deleted) meanwhile, and the note says so.
   */
  async function arrived(clientId: string) {
    const one = await findScheduled(client, clientId);
    if (!one) showScheduleNote({ icon: "check", text: "It was already sent" });
    return one;
  }
  /** Changes a message wherever it is by now: still going up, or there. */
  async function changeWaiting(
    message: OutgoingMessage,
    next: {
      body?: string;
      mentions?: string[];
      mentionAll?: boolean;
      sendAt: string | null;
    },
  ) {
    if (await change(message, next)) return;
    const one = await arrived(message.clientId);
    if (!one) return;
    const { sendAt, ...text } = next;
    if (sendAt) await server.update({ id: one.id, sendAt, ...text });
    else {
      if (text.body !== undefined) await server.update({ id: one.id, ...text });
      await server.sendNow(one.id);
    }
  }

  function undoable(
    text: string,
    icon: "clock" | "trash",
    undo: () => Promise<unknown>,
    clientId?: string,
  ) {
    showScheduleNote({
      icon,
      text,
      ...(clientId ? { upload: { clientId } } : {}),
      action: { label: "Undo", run: () => void attempt(undo) },
    });
  }

  return {
    async setTime(item: ScheduledItem, at: Date) {
      if (+at === +item.sendAt && !item.problem) return;
      const { upload } = item;
      const put = async (time: Date) => {
        const sendAt = time.toISOString();
        if (item.onServer) {
          await server.update({ id: item.id, sendAt });
          // Refused: another tab puts its files up, which is all it needs.
          if (upload) await change(upload, { sendAt }).catch(() => false);
        } else if (upload) await changeWaiting(upload, { sendAt });
      };
      if (!(await attempt(() => put(at)))) return;
      rememberChosen(at);
      const before = item.sendAt;
      // A time that is over can't come back: there is nothing to undo.
      if (+before <= Date.now()) {
        showScheduleNote({ icon: "clock", text: sendsText(at) });
      } else undoable(sendsText(at), "clock", () => put(before));
    },

    async remove(item: ScheduledItem) {
      const { upload } = item;
      if (item.onServer) {
        if (!(await attempt(() => server.remove(item.id)))) return false;
        if (upload) letGo(upload);
      } else if (upload && !(await takeBack(item.roomId, upload.clientId))) {
        return false;
      }
      undoable("Deleted, it will not be sent", "trash", async () => {
        if (item.onServer) await server.restore(item.id);
        if (upload) queue(upload);
      });
      return true;
    },

    async sendNow(item: ScheduledItem, changed?: ScheduledChange) {
      const { upload, room } = item;
      const next = changed ? await this.put(item, changed, true) : null;
      if (changed && !next) return false;
      // Its files still go up: it is sent as soon as they are there. With
      // `undo` there is another message in its place already.
      const goesUp = !next?.undo && upload ? upload : null;
      if (next?.clientId || goesUp) {
        let here = true;
        if (
          goesUp &&
          !(await attempt(async () => {
            here = await change(
              goesUp,
              item.onServer ? { thenSend: true } : { sendAt: null },
            );
          }))
        ) {
          return false;
        }
        if (goesUp && !here) {
          const id = item.onServer
            ? item.id
            : (await arrived(goesUp.clientId))?.id;
          if (!id || !(await attempt(() => server.sendNow(id)))) {
            return false;
          }
        }
        showScheduleNote({ icon: "clock", text: `Sending to ${room.title}` });
        return true;
      }
      if (item.onServer && !(await attempt(() => server.sendNow(item.id)))) {
        return false;
      }
      showScheduleNote({ icon: "check", text: `Sent to ${room.title}` });
      return true;
    },

    /** Again, for one whose files did not go up. */
    retry(item: ScheduledItem) {
      if (!item.upload) return;
      retryMessage(client, viewerId, item.roomId, item.upload.clientId);
    },

    async save(item: ScheduledItem, changed: ScheduledChange) {
      const done = await this.put(item, changed, false);
      if (!done) return false;
      if (+changed.sendAt !== +item.sendAt) rememberChosen(changed.sendAt);
      if (done.undo && +item.sendAt <= Date.now()) {
        showScheduleNote({
          icon: "clock",
          text: sendsText(changed.sendAt),
          ...(done.clientId ? { upload: { clientId: done.clientId } } : {}),
        });
      } else if (done.undo) {
        undoable(sendsText(changed.sendAt), "clock", done.undo, done.clientId);
      }
      return true;
    },

    /**
     * Puts a changed message in the old one's place. Null when refused;
     * without `undo` when nothing was different.
     */
    async put(
      item: ScheduledItem,
      changed: ScheduledChange,
      now: boolean,
    ): Promise<{ undo?: () => Promise<unknown>; clientId?: string } | null> {
      const { upload, mentions, mentionAll } = item;
      const { body, saved, going } = changed;
      /** Its text as it was, with who was mentioned in it. */
      const text = { body: item.body, mentions, mentionAll };
      const sendAt = changed.sendAt.toISOString();
      const sameFiles =
        saved.length === item.saved.length &&
        going.length === item.going.length &&
        going.every((file) =>
          item.going.some((one) => one.localId === file.localId),
        );
      const sameTime = +changed.sendAt === +item.sendAt;
      if (sameFiles && sameTime && body === item.body && !item.problem) {
        return {};
      }

      // Not on the server yet: changed where it waits, on this device.
      if (!item.onServer && upload) {
        if (sameFiles) {
          const time = now ? null : sendAt;
          if (
            !(await attempt(() =>
              changeWaiting(upload, { body, sendAt: time }),
            ))
          )
            return null;
          return {
            undo: () =>
              changeWaiting(upload, {
                ...text,
                sendAt: item.sendAt.toISOString(),
              }),
            clientId: upload.clientId,
          };
        }
        if (!(await takeBack(item.roomId, upload.clientId))) return null;
        const clientId = queue(upload, {
          body,
          ...mentionsLeft(upload, body),
          files: going,
          schedule: now ? null : { sendAt },
        });
        return {
          clientId,
          undo: async () => {
            if (await takeBack(item.roomId, clientId)) queue(upload);
          },
        };
      }

      const keepIds = saved.map((file) => file.id);
      // Only what was changed here: the rest may be newer on another device.
      const sameText =
        body === item.body && (!upload || !!upload.schedule?.edit?.sameText);
      const patch = {
        // An earlier time that is over stays as it is when it goes at once.
        ...(now || (sameTime && !item.problem) ? {} : { sendAt }),
        // With new files on their way the text may be empty: it goes with
        // them, as a message is never without both.
        ...(!sameText && (body || keepIds.length > 0) ? { body } : {}),
        ...(going.length > 0
          ? { uploading: true }
          : sameFiles
            ? {}
            : { attachmentIds: keepIds, uploading: false }),
      };
      const ok = await attempt(() =>
        inTurn(item.id, async () => {
          if (Object.keys(patch).length > 0) {
            await server.update({ id: item.id, ...patch });
          }
          // In the same turn: its files are not added after this.
          if (upload) letGo(upload);
        }),
      );
      if (!ok) return null;
      const clientId =
        going.length > 0
          ? queueEdit(item, { ...changed, keepIds, sameText }, now)
          : undefined;
      return {
        ...(clientId ? { clientId } : {}),
        undo: async () => {
          if (clientId) discardMessage(item.roomId, clientId);
          const before = {
            ...(sameText || (!item.body && item.saved.length === 0)
              ? {}
              : text),
            ...(!sameTime && +item.sendAt > Date.now()
              ? { sendAt: item.sendAt.toISOString() }
              : {}),
            ...(sameFiles && !clientId
              ? {}
              : {
                  attachmentIds: item.saved.map((file) => file.id),
                  // The old ones go up again: held until they are in.
                  uploading: Boolean(upload),
                }),
          };
          if (Object.keys(before).length > 0) {
            await inTurn(item.id, () =>
              server.update({ id: item.id, ...before }),
            );
          }
          if (upload) queue(upload);
        },
      };
    },
  };

  function queueEdit(
    item: ScheduledItem,
    changed: ScheduledChange & { keepIds: string[]; sameText: boolean },
    thenSend: boolean,
  ) {
    const clientId = crypto.randomUUID();
    void enqueueMessage(client, viewerId, {
      clientId,
      roomId: item.roomId,
      body: changed.body,
      replyTo: null,
      mentions: [],
      mentionAll: false,
      files: changed.going.map((file) => ({
        ...file,
        previewUrl: URL.createObjectURL(file.file),
      })),
      schedule: {
        sendAt: changed.sendAt.toISOString(),
        edit: {
          id: item.id,
          keepIds: changed.keepIds,
          thenSend,
          sameText: changed.sameText,
        },
      },
    });
    return clientId;
  }
}
export type ScheduledChanges = ReturnType<typeof useScheduledChanges>;
