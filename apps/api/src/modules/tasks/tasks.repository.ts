import type {
  DatabaseExecutor,
  TaskCategory,
  TaskEventKind,
  TaskPriority,
  TaskStatus,
  TaskGiving,
  TaskStanding,
} from "@veolms/database";
import type { TaskStatusFilter } from "@veolms/contracts";
import {
  sql,
  type Expression,
  type ExpressionBuilder,
  type SqlBool,
} from "kysely";
import type { Database } from "@veolms/database";

export type TaskScope = "mine" | "given" | "team";

/** What narrows a list or a count. `viewerId` decides what `mine` and `given` mean. */
export interface TaskFilters {
  viewerId: string;
  scope: TaskScope;
  /** Matches any of them; "open" is To do and Doing. */
  statuses?: readonly (TaskStatusFilter | "open")[];
  exceptStatuses?: boolean;
  /** A person's id, or "none" for unassigned. */
  assignee?: string;
  creatorId?: string;
  priorities?: readonly TaskPriority[];
  exceptPriorities?: boolean;
  category?: TaskCategory;
  roomId?: string;
  /** India's today, for the Status filter's "overdue". */
  today?: string;
  /** India's today: open tasks due before it are overdue. */
  overdueBefore?: string;
  /** Tasks that entered Doing before this are stuck. */
  stuckBefore?: Date;
  /** The same moment, for the Status filter's "stuck". */
  stuckSince?: Date;
  search?: string;
}

/** A date column comes back from the driver as a JS Date; the API speaks yyyy-mm-dd. Selected after the row, it replaces it. */
const DUE_ON_TEXT = sql<string | null>`to_char(tasks.due_on, 'YYYY-MM-DD')`.as(
  "due_on",
);

export type TaskSort = "newest" | "oldest" | "due" | "priority";

/** `%` and `_` in what a person typed are theirs, not wildcards. */
function likePattern(text: string) {
  return `%${text.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
}

function filterExpression(
  eb: ExpressionBuilder<Database, "tasks">,
  f: TaskFilters,
): Expression<SqlBool> {
  const v = f.viewerId;
  const all: Expression<SqlBool>[] = [];
  if (f.scope === "mine") {
    all.push(eb("tasks.assignee_id", "=", v));
  } else if (f.scope === "given") {
    all.push(
      eb.or([
        eb("tasks.assigned_by", "=", v),
        eb("tasks.forwarded_by", "=", v),
        eb("tasks.created_by", "=", v),
      ]),
      sql<SqlBool>`tasks.assignee_id is distinct from ${v}::uuid`,
    );
  }
  if (f.statuses?.length) {
    const any = sql<SqlBool>`(${sql.join(
      f.statuses.map((choice) =>
        choice === "open"
          ? sql`tasks.status <> 'done'`
          : choice === "overdue"
            ? sql`(tasks.status <> 'done' and coalesce(tasks.due_on < ${f.today}::date, false))`
            : choice === "stuck"
              ? sql`(tasks.status = 'doing' and tasks.status_changed_at < ${f.stuckSince})`
              : sql`tasks.status = ${choice}`,
      ),
      sql` or `,
    )})`;
    all.push(f.exceptStatuses ? eb.not(any) : any);
  }
  if (f.assignee === "none") all.push(eb("tasks.assignee_id", "is", null));
  else if (f.assignee) all.push(eb("tasks.assignee_id", "=", f.assignee));
  if (f.creatorId) all.push(eb("tasks.created_by", "=", f.creatorId));
  if (f.priorities?.length) {
    all.push(
      eb("tasks.priority", f.exceptPriorities ? "not in" : "in", f.priorities),
    );
  }
  if (f.category) all.push(eb("tasks.category", "=", f.category));
  if (f.roomId) {
    all.push(
      eb.or([
        eb("tasks.source_room_id", "=", f.roomId),
        eb.exists(
          eb
            .selectFrom("task_forward_cards as tfc")
            .innerJoin("chat_messages as m", (join) =>
              join
                .onRef("m.room_id", "=", "tfc.room_id")
                .onRef("m.seq", "=", "tfc.message_seq"),
            )
            .select("tfc.task_id")
            .whereRef("tfc.task_id", "=", "tasks.id")
            .where("tfc.room_id", "=", f.roomId)
            .where("m.deleted_at", "is", null),
        ),
      ]),
    );
  }
  if (f.overdueBefore) {
    all.push(
      eb("tasks.status", "<>", "done"),
      sql<SqlBool>`tasks.due_on < ${f.overdueBefore}::date`,
    );
  }
  if (f.stuckBefore) {
    all.push(
      eb("tasks.status", "=", "doing"),
      eb("tasks.status_changed_at", "<", f.stuckBefore),
    );
  }
  if (f.search) {
    const pattern = likePattern(f.search);
    const number = /^#?(\d{1,18})$/.exec(f.search)?.[1];
    all.push(
      eb.or([
        eb("tasks.title", "ilike", pattern),
        eb("tasks.plain_text", "ilike", pattern),
        ...(number ? [eb("tasks.id", "=", number)] : []),
      ]),
    );
  }
  return eb.and(all);
}

const PRIORITY_RANK = sql`case tasks.priority
  when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 else 3 end`;

/**
 * One page of tasks. The cursor is an offset (the lists are a team's, not
 * millions of rows): a task changing while someone scrolls can show twice.
 * shortcut: offset paging, move to keyset paging if a list ever reaches thousands.
 */
export async function listTasks(
  database: DatabaseExecutor,
  filters: TaskFilters,
  sort: TaskSort,
  offset: number,
  limit: number,
) {
  let query = database
    .selectFrom("tasks")
    .selectAll("tasks")
    .select([
      DUE_ON_TEXT,
      sql<number>`(select count(*) from task_comments c
        where c.task_id = tasks.id and c.deleted_at is null)::int`.as(
        "comment_count",
      ),
      sql<number>`(select count(*) from task_attachments a
        where a.task_id = tasks.id and a.comment_id is null)::int`.as(
        "attachment_count",
      ),
    ])
    .where((eb) => filterExpression(eb, filters));
  query =
    sort === "oldest"
      ? query
          .orderBy("tasks.last_activity_at", "asc")
          .orderBy("tasks.id", "asc")
      : sort === "due"
        ? query
            .orderBy(sql`tasks.due_on asc nulls last`)
            .orderBy("tasks.id", "desc")
        : sort === "priority"
          ? query
              .orderBy(PRIORITY_RANK)
              .orderBy("tasks.last_activity_at", "desc")
              .orderBy("tasks.id", "desc")
          : query
              .orderBy("tasks.last_activity_at", "desc")
              .orderBy("tasks.id", "desc");
  return await query
    .limit(limit + 1)
    .offset(offset)
    .execute();
}

/** How many tasks match, on every page. */
export async function countMatching(
  database: DatabaseExecutor,
  filters: TaskFilters,
): Promise<number> {
  const row = await database
    .selectFrom("tasks")
    .where((eb) => filterExpression(eb, filters))
    .select(sql<number>`count(*)::int`.as("total"))
    .executeTakeFirstOrThrow();
  return row.total;
}

/** Counts over a scope; `status` is left out of the filters so every chip has its number. */
export async function countTasks(
  database: DatabaseExecutor,
  filters: TaskFilters,
  today: string,
  stuckBefore: Date,
) {
  return await database
    .selectFrom("tasks")
    .where((eb) => filterExpression(eb, filters))
    .select([
      sql<number>`count(*) filter (where tasks.status = 'todo')::int`.as(
        "todo",
      ),
      sql<number>`count(*) filter (where tasks.status = 'doing')::int`.as(
        "doing",
      ),
      sql<number>`count(*) filter (where tasks.status = 'review')::int`.as(
        "review",
      ),
      sql<number>`count(*) filter (where tasks.status = 'done')::int`.as(
        "done",
      ),
      sql<number>`count(*) filter (
        where tasks.status <> 'done' and tasks.due_on < ${today}::date)::int`.as(
        "overdue",
      ),
      sql<number>`count(*) filter (
        where tasks.status = 'doing' and tasks.status_changed_at < ${stuckBefore})::int`.as(
        "stuck",
      ),
    ])
    .executeTakeFirstOrThrow();
}

/** Every person with open tasks, and how they stand (the team overview). */
export async function countOpenTasksByPerson(
  database: DatabaseExecutor,
  today: string,
  stuckBefore: Date,
) {
  // The row without a person counts what nobody has.
  return await database
    .selectFrom("tasks")
    .where("tasks.status", "<>", "done")
    .select([
      "tasks.assignee_id",
      sql<number>`count(*) filter (where tasks.status = 'todo')::int`.as(
        "todo",
      ),
      sql<number>`count(*) filter (where tasks.status = 'doing')::int`.as(
        "doing",
      ),
      sql<number>`count(*) filter (where tasks.status = 'review')::int`.as(
        "review",
      ),
      sql<number>`count(*) filter (where tasks.due_on < ${today}::date)::int`.as(
        "overdue",
      ),
      sql<number>`count(*) filter (
        where tasks.status = 'doing' and tasks.status_changed_at < ${stuckBefore})::int`.as(
        "stuck",
      ),
    ])
    .groupBy("tasks.assignee_id")
    .execute();
}

export async function findTask(
  database: DatabaseExecutor,
  taskId: string,
  options: { forUpdate?: boolean } = {},
) {
  let query = database
    .selectFrom("tasks")
    .selectAll("tasks")
    .select([
      DUE_ON_TEXT,
      sql<number>`(select count(*) from task_comments c
        where c.task_id = tasks.id and c.deleted_at is null)::int`.as(
        "comment_count",
      ),
      sql<number>`(select count(*) from task_attachments a
        where a.task_id = tasks.id and a.comment_id is null)::int`.as(
        "attachment_count",
      ),
    ])
    .where("tasks.id", "=", taskId);
  if (options.forUpdate) query = query.forUpdate();
  return await query.executeTakeFirst();
}

export async function insertTask(
  database: DatabaseExecutor,
  values: {
    title: string;
    description: string;
    plainText: string;
    priority: TaskPriority;
    category?: TaskCategory | null;
    dueOn: string | null;
    assigneeId: string | null;
    createdBy: string;
    sourceKind: "manual" | "chat";
    sourceRoomId?: string | null;
    sourceMessageSeq?: number | null;
  },
) {
  return await database
    .insertInto("tasks")
    .values({
      title: values.title,
      description: values.description,
      plain_text: values.plainText,
      priority: values.priority,
      category: values.category ?? null,
      due_on: values.dueOn,
      assignee_id: values.assigneeId,
      created_by: values.createdBy,
      assigned_by: values.assigneeId ? values.createdBy : null,
      source_kind: values.sourceKind,
      source_room_id: values.sourceRoomId ?? null,
      source_message_seq:
        values.sourceMessageSeq == null
          ? null
          : String(values.sourceMessageSeq),
    })
    .returning("id")
    .executeTakeFirstOrThrow();
}

export interface TaskPatch {
  title?: string;
  description?: string;
  plainText?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  category?: TaskCategory | null;
  dueOn?: string | null;
  assignee?: { id: string | null; by: string };
  forward?: { to: string; by: string };
  /** An Undo: who had given and forwarded it, as before what is taken back. */
  restore?: Omit<TaskGiving, "assigneeId">;
  statusChangedBy?: string;
  standing?: TaskStanding;
}

/** Applies a change and moves the task up the list (`last_activity_at`). */
export async function updateTask(
  database: DatabaseExecutor,
  taskId: string,
  patch: TaskPatch,
) {
  const now = new Date();
  await database
    .updateTable("tasks")
    .set({
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.description !== undefined
        ? { description: patch.description, plain_text: patch.plainText ?? "" }
        : {}),
      ...(patch.status !== undefined
        ? {
            status: patch.status,
            status_changed_at: now,
            status_changed_by: patch.statusChangedBy ?? null,
            done_at: patch.status === "done" ? now : null,
            done_by:
              patch.status === "done" ? (patch.statusChangedBy ?? null) : null,
            // An Undo: as it stood before, not from now.
            ...(patch.standing
              ? {
                  status_changed_at: new Date(patch.standing.statusChangedAt),
                  status_changed_by: patch.standing.statusChangedBy,
                  done_at: patch.standing.doneAt
                    ? new Date(patch.standing.doneAt)
                    : null,
                  done_by: patch.standing.doneBy,
                }
              : {}),
          }
        : {}),
      ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
      ...(patch.category !== undefined ? { category: patch.category } : {}),
      ...(patch.dueOn !== undefined ? { due_on: patch.dueOn } : {}),
      ...(patch.assignee
        ? {
            assignee_id: patch.assignee.id,
            assigned_by: patch.assignee.id ? patch.assignee.by : null,
          }
        : {}),
      ...(patch.forward
        ? {
            assignee_id: patch.forward.to,
            assigned_by: patch.forward.by,
            forwarded_by: patch.forward.by,
            forwarded_at: now,
          }
        : {}),
      // Last: it stands over what the change itself would write.
      ...(patch.restore
        ? {
            assigned_by: patch.restore.assignedBy,
            forwarded_by: patch.restore.forwardedBy,
            forwarded_at: patch.restore.forwardedAt
              ? new Date(patch.restore.forwardedAt)
              : null,
          }
        : {}),
      last_activity_at: now,
      updated_at: now,
    })
    .where("id", "=", taskId)
    .execute();
}

/** A comment or file added: the task moves up the list. */
export async function touchTask(database: DatabaseExecutor, taskId: string) {
  await database
    .updateTable("tasks")
    .set({ last_activity_at: new Date() })
    .where("id", "=", taskId)
    .execute();
}

/** Removes a task with its timeline, comments and files (they cascade). */
export async function deleteTask(database: DatabaseExecutor, taskId: string) {
  await database.deleteFrom("tasks").where("id", "=", taskId).execute();
}

export async function addEvent(
  database: DatabaseExecutor,
  event: {
    taskId: string;
    actorId: string | null;
    kind: TaskEventKind;
    from?: string | null;
    to?: string | null;
    was?: TaskGiving | TaskStanding;
  },
) {
  const { id } = await database
    .insertInto("task_events")
    .values({
      task_id: event.taskId,
      actor_id: event.actorId,
      kind: event.kind,
      from_value: event.from ?? null,
      to_value: event.to ?? null,
      was: event.was ? JSON.stringify(event.was) : null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return String(id);
}

/** What stood before this person's own assigned or forwarded event. */
export async function findGivingBefore(
  database: DatabaseExecutor,
  taskId: string,
  eventId: string,
  actorId: string,
) {
  const event = await database
    .selectFrom("task_events")
    .select("was")
    .where("task_id", "=", taskId)
    .where("id", "=", eventId)
    .where("kind", "in", ["assigned", "forwarded"])
    .where("actor_id", "=", actorId)
    .executeTakeFirst();
  return (event?.was ?? undefined) as TaskGiving | undefined;
}

/** How it stood before this person's own status event, and which word that was. */
export async function findStandingBefore(
  database: DatabaseExecutor,
  taskId: string,
  eventId: string,
  actorId: string,
) {
  const event = await database
    .selectFrom("task_events")
    .select(["was", "from_value"])
    .where("task_id", "=", taskId)
    .where("id", "=", eventId)
    .where("kind", "=", "status")
    .where("actor_id", "=", actorId)
    .executeTakeFirst();
  return event?.was
    ? { was: event.was as TaskStanding, from: event.from_value }
    : undefined;
}

/** Whether the task has an event of one of these kinds after that one. */
export async function hasEventAfter(
  database: DatabaseExecutor,
  taskId: string,
  eventId: string,
  kinds: TaskEventKind[],
) {
  const newer = await database
    .selectFrom("task_events")
    .select("id")
    .where("task_id", "=", taskId)
    .where("id", ">", eventId)
    .where("kind", "in", kinds)
    .limit(1)
    .executeTakeFirst();
  return Boolean(newer);
}

export async function listEvents(database: DatabaseExecutor, taskId: string) {
  return await database
    .selectFrom("task_events")
    .selectAll()
    .where("task_id", "=", taskId)
    .orderBy("id", "asc")
    .execute();
}

export async function insertComment(
  database: DatabaseExecutor,
  values: {
    id: string;
    taskId: string;
    authorId: string;
    content: string;
    plainText: string;
  },
) {
  await database
    .insertInto("task_comments")
    .values({
      id: values.id,
      task_id: values.taskId,
      author_id: values.authorId,
      content: values.content,
      plain_text: values.plainText,
    })
    .execute();
}

export async function listComments(database: DatabaseExecutor, taskId: string) {
  return await database
    .selectFrom("task_comments")
    .selectAll()
    .where("task_id", "=", taskId)
    .where("deleted_at", "is", null)
    .orderBy("created_at", "asc")
    .orderBy("id", "asc")
    .execute();
}

export async function findComment(
  database: DatabaseExecutor,
  taskId: string,
  commentId: string,
) {
  return await database
    .selectFrom("task_comments")
    .selectAll()
    .where("id", "=", commentId)
    .where("task_id", "=", taskId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

export async function editComment(
  database: DatabaseExecutor,
  commentId: string,
  values: { content: string; plainText: string; editedBy: string },
) {
  await database
    .updateTable("task_comments")
    .set({
      content: values.content,
      plain_text: values.plainText,
      updated_at: new Date(),
      edited_by: values.editedBy,
    })
    .where("id", "=", commentId)
    .execute();
}

export async function deleteComment(
  database: DatabaseExecutor,
  commentId: string,
  deletedBy: string,
) {
  await database
    .updateTable("task_comments")
    .set({ deleted_at: new Date(), deleted_by: deletedBy })
    .where("id", "=", commentId)
    .execute();
}

export async function listAttachments(
  database: DatabaseExecutor,
  taskId: string,
) {
  return await database
    .selectFrom("task_attachments")
    .select([
      "id",
      "comment_id",
      "kind",
      "file_name",
      "mime_type",
      "file_size",
      "width",
      "height",
      "duration_ms",
    ])
    .where("task_id", "=", taskId)
    .orderBy("created_at", "asc")
    .execute();
}

/** People as the lists show them. */
export async function getPeople(
  database: DatabaseExecutor,
  userIds: readonly string[],
) {
  if (userIds.length === 0) return [];
  return await database
    .selectFrom("users")
    .select(["id", "display_name", "avatar_data_url", "username", "is_deleted"])
    .where("id", "in", userIds)
    .execute();
}

/**
 * The people a task can be given to: everyone on the team, by name. A team
 * member is anyone with a platform role other than student.
 */
export async function listTeamPeople(
  database: DatabaseExecutor,
  search: string | undefined,
) {
  let query = database
    .selectFrom("users")
    .select([
      "users.id",
      "users.display_name",
      "users.avatar_data_url",
      "users.username",
    ])
    .where("users.is_deleted", "=", false)
    .where((eb) =>
      eb.exists(
        eb
          .selectFrom("user_roles")
          .innerJoin("roles", "roles.id", "user_roles.role_id")
          .select(sql.lit(1).as("one"))
          .whereRef("user_roles.user_id", "=", "users.id")
          .where("roles.name", "<>", "student"),
      ),
    )
    .orderBy("users.display_name", "asc")
    .limit(200);
  if (search)
    query = query.where("users.display_name", "ilike", likePattern(search));
  return await query.execute();
}

/**
 * The chat's name for a viewer who is in it: a group's title, or the other
 * person in a private chat. Rooms the viewer is not in are left out.
 */
export async function listRoomTitles(
  database: DatabaseExecutor,
  viewerId: string,
  roomIds: readonly string[],
) {
  if (roomIds.length === 0) return new Map<string, string>();
  const rows = await database
    .selectFrom("chat_rooms")
    .innerJoin("chat_members as me", (join) =>
      join
        .onRef("me.room_id", "=", "chat_rooms.id")
        .on("me.user_id", "=", viewerId)
        .on("me.state", "=", "active"),
    )
    .leftJoin("chat_members as other", (join) =>
      join
        .onRef("other.room_id", "=", "chat_rooms.id")
        .onRef("other.user_id", "<>", "me.user_id")
        .on("chat_rooms.kind", "=", "direct"),
    )
    .leftJoin("users as peer", "peer.id", "other.user_id")
    .select([
      "chat_rooms.id",
      "chat_rooms.title",
      "peer.display_name as peer_name",
    ])
    .where("chat_rooms.id", "in", roomIds)
    .execute();
  return new Map(
    rows.map((row) => [row.id, row.peer_name ?? row.title ?? "Chat"] as const),
  );
}

// ---------------------------------------------------------------- files

export interface NewAttachment {
  id: string;
  ownerId: string;
  kind: string;
  storageKey: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  width: number | null;
  height: number | null;
  durationMs?: number | null;
  chatUploadId?: string | null;
  taskId?: string | null;
}

export async function insertAttachment(
  database: DatabaseExecutor,
  file: NewAttachment,
) {
  await database
    .insertInto("task_attachments")
    .values({
      id: file.id,
      owner_id: file.ownerId,
      task_id: file.taskId ?? null,
      kind: file.kind,
      storage_key: file.storageKey,
      file_name: file.fileName,
      mime_type: file.mimeType,
      file_size: file.fileSize,
      width: file.width,
      height: file.height,
      duration_ms: file.durationMs ?? null,
      chat_upload_id: file.chatUploadId ?? null,
    })
    .execute();
}

/** A file, and the people on the task it belongs to (none while unsent). */
export async function findAttachment(
  database: DatabaseExecutor,
  attachmentId: string,
) {
  return await database
    .selectFrom("task_attachments as a")
    .leftJoin("tasks as t", "t.id", "a.task_id")
    .leftJoin("task_comments as c", "c.id", "a.comment_id")
    // A deleted comment's files are gone with it.
    .where("c.deleted_at", "is", null)
    .select([
      "a.id",
      "a.owner_id",
      "a.task_id",
      "a.storage_key",
      "a.file_name",
      "a.mime_type",
      "a.kind",
      "a.chat_upload_id",
      "t.assignee_id",
      "t.created_by",
      "t.assigned_by",
      "t.forwarded_by",
    ])
    .where("a.id", "=", attachmentId)
    .executeTakeFirst();
}

export async function uploadedBytesSince(
  database: DatabaseExecutor,
  ownerId: string,
  since: Date,
): Promise<number> {
  const row = await database
    .selectFrom("task_attachments")
    .select(sql<string>`coalesce(sum(file_size), 0)`.as("bytes"))
    .where("owner_id", "=", ownerId)
    .where("chat_upload_id", "is", null)
    .where("created_at", ">=", since)
    .executeTakeFirst();
  return Number(row?.bytes ?? 0);
}

/** Uploads of this person's own never sent with a task or comment. */
export async function listAbandonedAttachments(
  database: DatabaseExecutor,
  ownerId: string,
  olderThan: Date,
) {
  return await database
    .selectFrom("task_attachments")
    .select(["id", "storage_key"])
    .where("owner_id", "=", ownerId)
    .where("task_id", "is", null)
    .where("chat_upload_id", "is", null)
    .where("created_at", "<", olderThan)
    .limit(50)
    .execute();
}

/** Deletes those still unsent; answers what was deleted. */
export async function deleteUnclaimedAttachments(
  database: DatabaseExecutor,
  ids: readonly string[],
) {
  if (ids.length === 0) return [];
  return await database
    .deleteFrom("task_attachments")
    .where("id", "in", [...ids])
    .where("task_id", "is", null)
    .returning(["id", "storage_key"])
    .execute();
}

/**
 * Attaches the person's own unsent uploads to a task (or one of its
 * comments). Answers how many were claimed: fewer than asked means one was
 * not theirs, already sent, or gone.
 */
export async function claimAttachments(
  database: DatabaseExecutor,
  ownerId: string,
  ids: readonly string[],
  target: { taskId: string; commentId?: string },
): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await database
    .updateTable("task_attachments")
    .set({ task_id: target.taskId, comment_id: target.commentId ?? null })
    .where("id", "in", [...ids])
    .where("owner_id", "=", ownerId)
    .where("task_id", "is", null)
    .where("chat_upload_id", "is", null)
    .returning("id")
    .execute();
  return rows.length;
}

/** A chat message the person is in, for turning into a task. */
export async function findChatMessageFor(
  database: DatabaseExecutor,
  viewerId: string,
  roomId: string,
  seq: number,
) {
  const message = await database
    .selectFrom("chat_messages as m")
    .innerJoin("chat_members as me", (join) =>
      join
        .onRef("me.room_id", "=", "m.room_id")
        .on("me.user_id", "=", viewerId)
        .on("me.state", "=", "active"),
    )
    .innerJoin("chat_rooms as r", "r.id", "m.room_id")
    .select(["m.body", "r.kind as room_kind"])
    .where("m.room_id", "=", roomId)
    .where("m.seq", "=", String(seq))
    .where("m.deleted_at", "is", null)
    .executeTakeFirst();
  if (!message) return undefined;
  const others = await database
    .selectFrom("chat_members")
    .select("user_id")
    .where("room_id", "=", roomId)
    .where("state", "=", "active")
    .where("user_id", "<>", viewerId)
    .limit(2)
    .execute();
  return {
    body: message.body,
    isDirect: message.room_kind === "direct",
    onlyOtherId: others.length === 1 ? others[0]!.user_id : null,
  };
}

export async function findTaskBySource(
  database: DatabaseExecutor,
  roomId: string,
  seq: number,
) {
  return await database
    .selectFrom("tasks")
    .select("id")
    .where("source_room_id", "=", roomId)
    .where("source_message_seq", "=", String(seq))
    .executeTakeFirst();
}

export async function listForwardCardRooms(
  database: DatabaseExecutor,
  taskId: string,
): Promise<string[]> {
  const rows = await database
    .selectFrom("task_forward_cards")
    .select("room_id")
    .where("task_id", "=", taskId)
    .execute();
  return rows.map((row) => row.room_id);
}

/** The files a chat message holds, to be pointed at by a task. */
export async function copyChatFilesToTask(
  database: DatabaseExecutor,
  taskId: string,
  roomId: string,
  seq: number,
) {
  await sql`
    insert into task_attachments (
      owner_id, task_id, kind, storage_key, file_name, mime_type, file_size,
      width, height, duration_ms, chat_upload_id, created_at
    )
    select
      u.owner_id, ${taskId}::bigint, u.kind, u.storage_key, u.file_name,
      u.mime_type, u.size_bytes, u.width, u.height, u.duration_ms, u.id,
      u.created_at
    from chat_uploads u
    where u.room_id = ${roomId}::uuid
      and u.message_seq = ${seq}
      and u.removed_at is null
    on conflict do nothing
  `.execute(database);
}

/** Of these people the one with the fewest open tasks, then longest without. */
export async function findLeastBusy(
  database: DatabaseExecutor,
  userIds: readonly string[],
): Promise<string | null> {
  const result = await sql<{ id: string }>`
    select person.id
    from unnest(${[...userIds]}::uuid[]) as person (id)
    left join tasks t on t.assignee_id = person.id
    group by person.id
    order by count(t.id) filter (where t.status <> 'done'),
      max(t.created_at) nulls first, person.id
    limit 1
  `.execute(database);
  return result.rows[0]?.id ?? null;
}

/**
 * An open task of this person made in the last two weeks whose title is
 * nearly the same (trigram similarity), the closest first. `seenBy`: only
 * one this person is on; null for who may read every task.
 */
export async function findSimilarOpen(
  database: DatabaseExecutor,
  assigneeId: string | null,
  title: string,
  seenBy: string | null,
) {
  const result = await sql<{ id: string; title: string }>`
    select id::text as id, title
    from tasks
    where status <> 'done'
      and created_at > now() - interval '14 days'
      and assignee_id is not distinct from ${assigneeId}::uuid
      and (
        ${seenBy}::uuid is null
        or ${seenBy}::uuid in (assignee_id, created_by, assigned_by, forwarded_by)
      )
      and similarity(lower(title), lower(${title})) >= 0.6
    order by similarity(lower(title), lower(${title})) desc, id desc
    limit 1
  `.execute(database);
  return result.rows[0] ?? null;
}
