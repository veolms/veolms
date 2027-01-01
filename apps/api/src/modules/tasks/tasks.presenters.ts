import {
  TASK_STUCK_DAYS,
  type TaskAttachment,
  type TaskComment,
  type TaskEvent,
  type TaskPerson,
  type TaskStatus,
  type TaskSummary,
} from "@veolms/contracts";

import { displayAvatarUrl } from "../avatars/index.ts";
import { isTaskOverdue } from "./tasks.dates.ts";
import type * as repository from "./tasks.repository.ts";

export const STATUS_WORDS: Record<TaskStatus, string> = {
  todo: "To do",
  doing: "Doing",
  review: "Manual review",
  done: "Done",
};

const DAY_MS = 24 * 60 * 60 * 1000;
export const stuckBefore = (now = new Date()) =>
  new Date(now.getTime() - TASK_STUCK_DAYS * DAY_MS);

type PersonRow = Awaited<ReturnType<typeof repository.getPeople>>[number];
export type PeopleById = Map<string, TaskPerson>;

export function presentPerson(row: PersonRow): TaskPerson {
  return {
    id: row.id,
    name: row.is_deleted ? "Deleted user" : row.display_name,
    avatarUrl: row.is_deleted ? null : displayAvatarUrl(row.avatar_data_url),
    username: row.is_deleted ? null : row.username,
  };
}

export function peopleMap(rows: readonly PersonRow[]): PeopleById {
  return new Map(rows.map((row) => [row.id, presentPerson(row)]));
}

export const personOf = (people: PeopleById, id: string | null) =>
  (id ? people.get(id) : undefined) ?? null;

type TaskRow = NonNullable<Awaited<ReturnType<typeof repository.findTask>>>;

/** Every user a list of tasks names, to look up once. */
export function peopleIn(rows: readonly TaskRow[]): string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    for (const id of [
      row.assignee_id,
      row.created_by,
      row.assigned_by,
      row.forwarded_by,
    ]) {
      if (id) ids.add(id);
    }
  }
  return [...ids];
}

export function presentSummary(
  row: TaskRow,
  people: PeopleById,
  roomTitles: ReadonlyMap<string, string>,
  now = new Date(),
): TaskSummary {
  const dueOn = row.due_on ? String(row.due_on).slice(0, 10) : null;
  return {
    id: String(row.id),
    title: row.title,
    status: row.status,
    priority: row.priority,
    category: row.category,
    dueOn,
    statusChangedAt: row.status_changed_at.toISOString(),
    lastActivityAt: row.last_activity_at.toISOString(),
    createdAt: row.created_at.toISOString(),
    assignee: personOf(people, row.assignee_id),
    createdBy: personOf(people, row.created_by),
    assignedBy: personOf(people, row.assigned_by),
    forwardedBy: personOf(people, row.forwarded_by),
    stuck:
      row.status === "doing" &&
      row.status_changed_at.getTime() < stuckBefore(now).getTime(),
    overdue: isTaskOverdue({ status: row.status, dueOn }, now),
    source: {
      kind: row.source_kind,
      roomId: row.source_room_id,
      seq:
        row.source_message_seq === null ? null : Number(row.source_message_seq),
      roomTitle: row.source_room_id
        ? (roomTitles.get(row.source_room_id) ?? null)
        : null,
    },
    commentCount: row.comment_count,
    attachmentCount: row.attachment_count,
  };
}

type EventRow = Awaited<ReturnType<typeof repository.listEvents>>[number];

export function presentEvent(row: EventRow, people: PeopleById): TaskEvent {
  return {
    id: String(row.id),
    kind: row.kind,
    actor: personOf(people, row.actor_id),
    from: row.from_value,
    // A comment's words come with the comment, and go when it is deleted.
    to: row.kind === "comment" ? null : row.to_value,
    at: row.created_at.toISOString(),
  };
}

type AttachmentRow = Awaited<
  ReturnType<typeof repository.listAttachments>
>[number];

export function presentAttachment(row: AttachmentRow): TaskAttachment {
  return {
    id: row.id,
    kind: row.kind,
    name: row.file_name,
    mimeType: row.mime_type,
    size: Number(row.file_size),
    width: row.width,
    height: row.height,
    durationMs: row.duration_ms,
    url: `/tasks/attachments/${row.id}`,
  };
}

type CommentRow = Awaited<ReturnType<typeof repository.listComments>>[number];

export function presentComment(
  row: CommentRow,
  people: PeopleById,
  attachments: readonly TaskAttachment[],
  canChange: boolean,
): TaskComment {
  return {
    id: row.id,
    author: personOf(people, row.author_id),
    content: row.content,
    createdAt: row.created_at.toISOString(),
    editedAt:
      row.edited_by && row.updated_at ? row.updated_at.toISOString() : null,
    attachments: [...attachments],
    canChange,
  };
}
