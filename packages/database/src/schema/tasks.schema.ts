import type { ColumnType, Generated, JSONColumnType } from "kysely";

/** Task tables (migration 20261219100000-create-tasks). */

type BigIntColumn = ColumnType<string, number | string, number | string>;

export type TaskStatus = "todo" | "doing" | "review" | "done";
export type TaskPriority = "low" | "medium" | "high" | "urgent";
/** What kind of work a task is (null: not sorted yet). */
export type TaskCategory =
  | "course"
  | "video"
  | "content"
  | "bug"
  | "payments"
  | "marketing"
  | "operations"
  | "other";
/** `chat`: made from a chat message; `manual`: made in the Tasks module. */
export type TaskSourceKind = "manual" | "chat";

export type TaskEventKind =
  | "created"
  | "assigned"
  | "status"
  | "title"
  | "due"
  | "forwarded"
  | "priority"
  | "description"
  | "comment"
  | "attachment";

export interface TaskTable {
  /** The number people see (#42). Kept from `chat_tasks.id`. */
  id: Generated<string>;
  title: string;
  /** The task's text (Markdown, as the discussion editor writes it). */
  description: Generated<string>;
  plain_text: Generated<string>;
  status: Generated<TaskStatus>;
  priority: Generated<TaskPriority>;
  category: ColumnType<
    TaskCategory | null,
    TaskCategory | null | undefined,
    TaskCategory | null
  >;
  /** `yyyy-mm-dd`. */
  due_on: string | null;
  assignee_id: string | null;
  created_by: string | null;
  /** Who gave it to the current assignee (the first giver, or the forwarder). */
  assigned_by: string | null;
  forwarded_by: string | null;
  forwarded_at: Date | null;
  status_changed_at: Generated<Date>;
  status_changed_by: string | null;
  done_at: Date | null;
  done_by: string | null;
  source_kind: Generated<TaskSourceKind>;
  /** The chat message it came from; both null once that message is gone. */
  source_room_id: string | null;
  source_message_seq: BigIntColumn | null;
  last_activity_at: Generated<Date>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Who had a task and how it came to them; `forwardedAt` is an ISO time. */
export interface TaskGiving {
  assigneeId: string | null;
  assignedBy: string | null;
  forwardedBy: string | null;
  forwardedAt: string | null;
}

/** Since when a task had stood in its status; times are ISO. */
export interface TaskStanding {
  statusChangedAt: string;
  statusChangedBy: string | null;
  doneAt: string | null;
  doneBy: string | null;
}

/** What happened to a task, oldest first. */
export interface TaskEventTable {
  id: Generated<string>;
  task_id: string;
  actor_id: string | null;
  kind: TaskEventKind;
  /** Status words, a person's name, a title or a day, as shown. */
  from_value: string | null;
  to_value: string | null;
  /** Assigned, forwarded and status events: as it stood before, for Undo. */
  was: JSONColumnType<
    TaskGiving | TaskStanding | null,
    string | null | undefined,
    string | null
  >;
  created_at: Generated<Date>;
}

export interface TaskCommentTable {
  id: string;
  task_id: string;
  author_id: string | null;
  content: string;
  plain_text: string;
  created_at: Generated<Date>;
  updated_at: Date | null;
  edited_by: string | null;
  deleted_at: Date | null;
  deleted_by: string | null;
}

export interface TaskAttachmentTable {
  id: Generated<string>;
  owner_id: string | null;
  /** Null until the upload is claimed by the task or comment it is sent with. */
  task_id: string | null;
  comment_id: string | null;
  kind: Generated<string>;
  storage_key: string;
  file_name: string;
  mime_type: string;
  file_size: ColumnType<string, number | string, number | string>;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  /** Came from a chat message: the same stored file, nothing copied. */
  chat_upload_id: string | null;
  created_at: Generated<Date>;
}

export interface TaskReminderRunTable {
  run_date: string;
  ran_at: Generated<Date>;
}

/** Forward cards posted in chat so a chat's open tasks include forwarded ones. */
export interface TaskForwardCardTable {
  task_id: BigIntColumn;
  room_id: string;
  message_seq: BigIntColumn;
  created_at: Generated<Date>;
}
