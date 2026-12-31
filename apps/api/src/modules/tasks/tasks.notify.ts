import type { Database } from "@veolms/database";
import type { Transaction } from "kysely";

import { createOutboxService } from "../../events/outbox.service.ts";

const outbox = createOutboxService();
const clip = (text: string, max = 255) =>
  text.replace(/\s+/gu, " ").trim().slice(0, max);

/** The task's page, where every note below lands. */
const linkTo = (taskId: string) => `/tasks/${taskId}`;

/**
 * Notes about tasks, queued in the same transaction as the change: either
 * both happen or neither. A person is never told about their own action.
 */
export const taskNotes = {
  async assigned(
    db: Transaction<Database>,
    note: {
      taskId: string;
      title: string;
      actorId: string;
      actorName: string;
      recipientId: string | null;
      forwarded: boolean;
    },
  ) {
    if (!note.recipientId || note.recipientId === note.actorId) return;
    await outbox.publish(db, {
      type: "task.assigned",
      version: 1,
      dedupeKey: `task.assigned:${note.taskId}:${note.recipientId}:${crypto.randomUUID()}`,
      occurredAt: new Date(),
      payload: {
        recipientUserId: note.recipientId,
        actorName: clip(note.actorName) || "Someone",
        taskTitle: clip(note.title) || "Task",
        forwarded: note.forwarded,
        deepLink: linkTo(note.taskId),
      },
    });
  },

  /**
   * Whoever can set an owner hears that a task has nobody. Who may not open
   * the task is not told what it is, and is led to where owners are set.
   */
  async nobodyThere(
    db: Transaction<Database>,
    note: {
      taskId: string;
      title: string;
      recipients: ReadonlyArray<{ id: string; maySee: boolean }>;
    },
  ) {
    for (const { id: recipientUserId, maySee } of note.recipients) {
      await outbox.publish(db, {
        type: "task.unassigned",
        version: 1,
        dedupeKey: `task.unassigned:${note.taskId}:${recipientUserId}`,
        occurredAt: new Date(),
        payload: {
          recipientUserId,
          taskTitle: maySee ? clip(note.title) || "Task" : "A task",
          deepLink: maySee ? linkTo(note.taskId) : "/platform/ai",
        },
      });
    }
  },

  /** Everyone with a stake in the task but the commenter. */
  async commented(
    db: Transaction<Database>,
    note: {
      taskId: string;
      title: string;
      actorId: string;
      actorName: string;
      snippet: string;
      recipientIds: readonly (string | null)[];
    },
  ) {
    for (const recipientId of new Set(note.recipientIds)) {
      if (!recipientId || recipientId === note.actorId) continue;
      await outbox.publish(db, {
        type: "task.commented",
        version: 1,
        dedupeKey: `task.commented:${note.taskId}:${recipientId}:${crypto.randomUUID()}`,
        occurredAt: new Date(),
        payload: {
          recipientUserId: recipientId,
          actorName: clip(note.actorName) || "Someone",
          taskTitle: clip(note.title) || "Task",
          snippet: clip(note.snippet),
          deepLink: linkTo(note.taskId),
        },
      });
    }
  },

  /** The people who made or gave the task hear it is finished. */
  async done(
    db: Transaction<Database>,
    note: {
      taskId: string;
      title: string;
      actorId: string;
      actorName: string;
      recipientIds: readonly (string | null)[];
    },
  ) {
    for (const recipientId of new Set(note.recipientIds)) {
      if (!recipientId || recipientId === note.actorId) continue;
      await outbox.publish(db, {
        type: "task.done",
        version: 1,
        dedupeKey: `task.done:${note.taskId}:${recipientId}:${crypto.randomUUID()}`,
        occurredAt: new Date(),
        payload: {
          recipientUserId: recipientId,
          actorName: clip(note.actorName) || "Someone",
          taskTitle: clip(note.title) || "Task",
          deepLink: linkTo(note.taskId),
        },
      });
    }
  },
};
