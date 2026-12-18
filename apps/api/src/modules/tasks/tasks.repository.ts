import type {
  DatabaseExecutor,
  TaskEventKind,
  TaskPriority,
  TaskStatus,
} from "@veolms/database";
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
  status?: TaskStatus;
  /** A person's id, or "none" for unassigned. */
  assignee?: string;
  creatorId?: string;
  priority?: TaskPriority;
  roomId?: string;
  /** India's today: open tasks due before it are overdue. */
  overdueBefore?: string;
  /** Tasks that entered Doing before this are stuck. */
  stuckBefore?: Date;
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
  if (f.status) all.push(eb("tasks.status", "=", f.status));
  if (f.assignee === "none") all.push(eb("tasks.assignee_id", "is", null));
  else if (f.assignee) all.push(eb("tasks.assignee_id", "=", f.assignee));
  if (f.creatorId) all.push(eb("tasks.created_by", "=", f.creatorId));
  if (f.priority) all.push(eb("tasks.priority", "=", f.priority));
  if (f.roomId) all.push(eb("tasks.source_room_id", "=", f.roomId));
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
  return await database
    .selectFrom("tasks")
    .where("tasks.assignee_id", "is not", null)
    .where("tasks.status", "<>", "done")
    .select([
      "tasks.assignee_id",
      sql<number>`count(*) filter (where tasks.status = 'todo')::int`.as(
        "todo",
      ),
      sql<number>`count(*) filter (where tasks.status = 'doing')::int`.as(
        "doing",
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
      due_on: values.dueOn,
      assignee_id: values.assigneeId,
      created_by: values.createdBy,
      assigned_by: values.assigneeId ? values.createdBy : null,
      source_kind: values.sourceKind,
      source_room_id: values.sourceRoomId ?? null,
      source_message_seq: values.sourceMessageSeq ?? null,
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
  dueOn?: string | null;
  assignee?: { id: string | null; by: string };
  forward?: { to: string; by: string };
  statusChangedBy?: string;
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
          }
        : {}),
      ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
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

export async function addEvent(
  database: DatabaseExecutor,
  event: {
    taskId: string;
    actorId: string | null;
    kind: TaskEventKind;
    from?: string | null;
    to?: string | null;
  },
) {
  await database
    .insertInto("task_events")
    .values({
      task_id: event.taskId,
      actor_id: event.actorId,
      kind: event.kind,
      from_value: event.from ?? null,
      to_value: event.to ?? null,
    })
    .execute();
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
