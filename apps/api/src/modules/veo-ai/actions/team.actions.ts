/**
 * What an AI app may change in tasks and the team. Tasks are staff's own and
 * change at once; roles, invites and deletes wait for the person's click
 * with a fresh proof of who they are.
 */
import {
  createTeamInvitationsRequestSchema,
  setTeamMemberTitleRequestSchema,
  taskCommentRequestSchema,
  taskCreateRequestSchema,
  taskForwardRequestSchema,
  taskFromMessageRequestSchema,
  taskPrioritySchema,
  taskStatusSchema,
  taskCategorySchema,
  teamRoleUpsertRequestSchema,
  withImpliedPermissions,
  type CreateTeamInvitationsResponse,
  type TaskDetailResponse,
  type TaskListResponse,
  type TeamInvitation,
  type TeamInvitationListResponse,
  type TeamMember,
  type TeamMemberListResponse,
  type TeamRole,
  type TeamRoleListResponse,
} from "@veolms/contracts";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { maskEmail } from "../../team/invitations/invitation-token.ts";
import { findOnPages, queryOf } from "../tools/read-job.ts";
import { messageKey } from "../tools/staff-messages.repository.ts";
import { staffRoom } from "../tools/staff-rooms.ts";
import { readableTasks } from "../tools/team-read.tools.ts";
import type { AppReader } from "./act-as.ts";
import { defineAction, type LookContext } from "./action.ts";
import { EXAMPLE, id } from "./course-looks.ts";

const door = "team_change";
const refuse = (code: string, message: string, status = 409) =>
  new AppError(status, code, message);

/* -------------------------------------------------------------- tasks */

const task = { door, permission: null } as const;
const now = { ...task, mode: "change" } as const;
const ofTask = z.strictObject({ taskId: z.string().regex(/^\d{1,18}$/u) });
const ofComment = ofTask.extend({ commentId: id });
const text = taskCommentRequestSchema.shape.content;

const taskNow = async ({ api }: LookContext, taskId: string) =>
  (await api.get(`/tasks/${taskId}`)) as TaskDetailResponse;
/** A task is called by its number: its title may hold a learner's words. */
const nameOf = (taskId: string) => `task #${taskId}`;

const madeTask = {
  answer: ([made]: readonly unknown[]) => ({
    done: true as const,
    taskId: (made as TaskDetailResponse).task.id,
  }),
  output: z.object({ done: z.literal(true), taskId: z.string() }),
};

async function staffOnly(
  { services }: LookContext,
  assigneeId: string | null | undefined,
) {
  if (assigneeId && (await services.learnersAmong([assigneeId])).size > 0)
    throw refuse("NOT_STAFF", "This person is not staff.");
}

/** The same thing asked for again within this time is a retry. */
const REPEAT_MS = 10 * 60_000;

const taskAdd = defineAction({
  ...now,
  ...madeTask,
  action: "task_add",
  does: "Make a task. Without assigneeId it is this person's own; null is nobody's.",
  example: { title: "Record lesson 4", dueOn: "2027-01-15" },
  input: taskCreateRequestSchema.omit({ attachmentIds: true }),
  look: async (context, { title, assigneeId }) => {
    await staffOnly(context, assigneeId);
    // shortcut: a repeat is known by its title, and one sent while the first
    // still runs gets through; take a onceKey if that ever happens.
    const lists = (await Promise.all(
      ["mine", "given"].map((scope) =>
        context.api.get(`/tasks${queryOf({ scope, limit: 50 })}`),
      ),
    )) as TaskListResponse[];
    if (
      lists
        .flatMap((list) => list.items)
        .some(
          (one) =>
            one.title === title &&
            one.createdBy?.id === context.actor.id &&
            Date.now() - Date.parse(one.createdAt) < REPEAT_MS,
        )
    )
      throw refuse(
        "ALREADY_THERE",
        "This person made a task with this title a moment ago.",
      );
    return { says: "Make a task" };
  },
  calls: (body) => [{ method: "POST", path: "/tasks", body }],
});

const taskFromMessage = defineAction({
  ...now,
  ...madeTask,
  action: "task_from_message",
  does: "Make a task of a message in a chat where everyone is staff.",
  example: { roomId: EXAMPLE, seq: 12 },
  input: taskFromMessageRequestSchema,
  look: async (context, { roomId, seq, assigneeId }) => {
    const { api, services } = context;
    await staffRoom(api, services, roomId);
    await staffOnly(context, assigneeId);
    const message = { roomId, seq };
    if (!(await services.writtenByStaff([message])).has(messageKey(message)))
      throw refuse(
        "HAS_HIDDEN_DETAILS",
        "Staff did not write this message themselves. The person makes a task of it in ProCodrr.",
      );
    return { says: "Make a task of a message" };
  },
  calls: (body) => [{ method: "POST", path: "/tasks/from-message", body }],
});

const taskEdit = defineAction({
  ...now,
  action: "task_edit",
  does: "Change a task: its status, title, text, day, priority, category or who works on it.",
  example: { taskId: "42", status: "done" as const },
  input: ofTask
    .extend({
      status: taskStatusSchema.optional(),
      title: taskCreateRequestSchema.shape.title.optional(),
      description: taskCreateRequestSchema.shape.description,
      dueOn: taskCreateRequestSchema.shape.dueOn,
      priority: taskPrioritySchema.optional(),
      category: taskCategorySchema.nullable().optional(),
      assigneeId: id.nullable().optional(),
    })
    .refine(
      (input) => Object.values(input).filter((v) => v !== undefined).length > 1,
      "Say what to change.",
    ),
  look: async (context, { taskId, title, description, assigneeId }) => {
    await staffOnly(context, assigneeId);
    if (title !== undefined || description !== undefined) {
      const old = await taskNow(context, taskId);
      const { api, services } = context;
      if (!(await readableTasks(api, services, [old.task])).has(old.task.id))
        throw refuse(
          "HAS_HIDDEN_DETAILS",
          "This task was made in a chat with learners. Its words are read and changed in ProCodrr.",
        );
      if (title !== undefined) await services.assertShownWhole(old.task.title);
      if (description !== undefined)
        await services.assertShownWhole(old.description);
    }
    return { says: `Change ${nameOf(taskId)}` };
  },
  calls: ({ taskId, ...body }) => [
    { method: "PATCH", path: `/tasks/${taskId}`, body },
  ],
  ...madeTask,
});

const taskForward = defineAction({
  ...now,
  ...madeTask,
  action: "task_forward",
  does: "Pass a task on to another person of the team, with a line for them if you like.",
  example: { taskId: "42", assigneeId: EXAMPLE },
  input: ofTask.extend(taskForwardRequestSchema.shape),
  look: async (context, { taskId, assigneeId }) => {
    await staffOnly(context, assigneeId);
    return { says: `Pass ${nameOf(taskId)} on` };
  },
  calls: ({ taskId, ...body }) => [
    { method: "POST", path: `/tasks/${taskId}/forward`, body },
  ],
});

const taskComment = defineAction({
  ...now,
  action: "task_comment",
  does: "Write a comment on a task.",
  example: { taskId: "42", text: "The recording is up." },
  input: ofTask.extend({ text }),
  look: async (context, { taskId, text: content }) => {
    const { comments } = await taskNow(context, taskId);
    if (
      comments.some(
        (one) => one.author?.id === context.actor.id && one.content === content,
      )
    )
      throw refuse("ALREADY_THERE", "This comment is on the task already.");
    return { says: `Write on ${nameOf(taskId)}` };
  },
  calls: ({ taskId, text: content }) => [
    { method: "POST", path: `/tasks/${taskId}/comments`, body: { content } },
  ],
  answer: ([detail]) => ({
    done: true as const,
    commentId: (detail as TaskDetailResponse).comments.at(-1)!.id,
  }),
  output: z.object({ done: z.literal(true), commentId: id }),
});

async function ownComment(
  context: LookContext,
  { taskId, commentId }: z.infer<typeof ofComment>,
) {
  const { comments } = await taskNow(context, taskId);
  const found = comments.find((one) => one.id === commentId);
  if (!found) throw refuse("NOT_FOUND", "There is no comment here.", 404);
  if (found.author?.id !== context.actor.id)
    throw refuse("NOT_YOURS", "Only this person's own comment.", 403);
  return found;
}

const taskCommentEdit = defineAction({
  ...now,
  ...madeTask,
  action: "task_comment_edit",
  does: "Write this person's own comment on a task anew. The text replaces the old one.",
  example: { taskId: "42", commentId: EXAMPLE, text: "The recording is up." },
  input: ofComment.extend({ text }),
  look: async (context, input) => {
    const { content } = await ownComment(context, input);
    await context.services.assertShownWhole(content);
    return { says: `Change a comment on ${nameOf(input.taskId)}` };
  },
  calls: ({ taskId, commentId, text: content }) => [
    {
      method: "PATCH",
      path: `/tasks/${taskId}/comments/${commentId}`,
      body: { content },
    },
  ],
});

const gone = { mode: "confirm", proof: true, removes: true } as const;
const FOR_GOOD = "This cannot be undone.";

const taskDelete = defineAction({
  ...task,
  ...gone,
  action: "task_delete",
  does: "Delete a task with its comments and files.",
  example: { taskId: "42" },
  input: ofTask,
  look: async (context, { taskId }) => {
    const old = await taskNow(context, taskId);
    return {
      says: `Delete ${nameOf(taskId)}`,
      page: `Delete ${nameOf(taskId)}: "${old.task.title}"`,
      before: {
        text: old.description,
        comments: old.comments.length,
        files: old.task.attachmentCount,
        lastActivityAt: old.task.lastActivityAt,
      },
      after: { text: null, comments: 0, files: 0 },
      warning: FOR_GOOD,
    };
  },
  calls: ({ taskId }) => [{ method: "DELETE", path: `/tasks/${taskId}` }],
});

const taskCommentDelete = defineAction({
  ...task,
  ...gone,
  action: "task_comment_delete",
  does: "Delete this person's own comment on a task.",
  example: { taskId: "42", commentId: EXAMPLE },
  input: ofComment,
  look: async (context, input) => {
    const { content } = await ownComment(context, input);
    return {
      says: `Delete a comment on ${nameOf(input.taskId)}`,
      before: { comment: content },
      after: { comment: null },
      warning: FOR_GOOD,
    };
  },
  calls: ({ taskId, commentId }) => [
    { method: "DELETE", path: `/tasks/${taskId}/comments/${commentId}` },
  ],
});

/* -------------------------------------------------------------- roles */

const academy = { door, platformWide: true } as const;
const proven = { mode: "confirm", proof: true } as const;
const role = { ...academy, ...proven } as const;

const rolesNow = async (api: AppReader) =>
  ((await api.get("/team/roles")) as TeamRoleListResponse).roles;
const ROLE_MISSING = "There is no such role. team_read, roles lists them.";

async function rolesOf(
  { api }: LookContext,
  ids: readonly string[],
): Promise<TeamRole[]> {
  const all = await rolesNow(api);
  return [...new Set(ids)].map((wanted) => {
    const found = all.find((one) => one.id === wanted);
    if (!found) throw refuse("ROLE_NOT_FOUND", ROLE_MISSING, 404);
    return found;
  });
}
const namesOf = (roles: readonly { name: string }[]) =>
  roles.map((one) => one.name).toSorted();
const rightsOf = (roles: readonly TeamRole[]) =>
  [...new Set(roles.flatMap((one) => one.permissions))].toSorted();
const without = (from: readonly string[], those: readonly string[]) =>
  from.filter((one) => !those.includes(one));

const roleName = teamRoleUpsertRequestSchema.shape.name;
const { description, permissions } = teamRoleUpsertRequestSchema.shape;

const roleAdd = defineAction({
  ...role,
  permission: "role.create",
  action: "role_add",
  does: "Make a staff role with the rights it gives.",
  example: { roleName: "Helper desk", permissions: ["support.read" as const] },
  input: z.strictObject({ roleName, description, permissions }),
  look: async (_context, input) => ({
    says: `Make the role "${input.roleName}"`,
    after: {
      name: input.roleName,
      description: input.description ?? null,
      // A right brings the ones it needs: the route adds them.
      permissions: [...withImpliedPermissions(input.permissions)].toSorted(),
    },
  }),
  calls: ({ roleName: name, ...body }) => [
    { method: "POST", path: "/team/roles", body: { name, ...body } },
  ],
});

const roleEdit = defineAction({
  ...role,
  permission: "role.update",
  action: "role_edit",
  does: "Change a staff role. permissions is the whole new list: a right left out is taken away from everyone with this role.",
  example: { roleId: EXAMPLE, permissions: ["support.read" as const] },
  input: z
    .strictObject({
      roleId: id,
      roleName: roleName.optional(),
      description,
      permissions: permissions.optional(),
    })
    .refine(
      (input) => Object.values(input).filter((v) => v !== undefined).length > 1,
      "Say what to change.",
    ),
  look: async (context, input) => {
    const [old] = await rolesOf(context, [input.roleId]);
    const has = old!.permissions.toSorted();
    const next = [
      ...withImpliedPermissions(input.permissions ?? old!.permissions),
    ].toSorted();
    if (old!.isSystem && input.roleName && input.roleName !== old!.name)
      throw refuse("BUILT_IN_ROLE", "A built-in role keeps its name.");
    return {
      says: `Change the role "${old!.name}"`,
      before: {
        name: old!.name,
        description: old!.description,
        permissions: has,
        people: old!.memberCount,
      },
      after: {
        name: input.roleName ?? old!.name,
        description:
          input.description === undefined
            ? old!.description
            : input.description,
        added: without(next, has),
        removed: without(has, next),
      },
      warning: `${old!.memberCount} people have this role now.`,
    };
  },
  calls: (input, { before }) => [
    {
      method: "PATCH",
      path: `/team/roles/${input.roleId}`,
      body: {
        name: input.roleName ?? before!.name,
        description:
          input.description === undefined
            ? before!.description
            : input.description,
        permissions: input.permissions ?? before!.permissions,
      },
    },
  ],
});

const roleDelete = defineAction({
  ...role,
  removes: true,
  permission: "role.delete",
  action: "role_delete",
  does: "Delete a staff role that nobody has.",
  example: { roleId: EXAMPLE },
  input: z.strictObject({ roleId: id }),
  look: async (context, { roleId }) => {
    const [old] = await rolesOf(context, [roleId]);
    return {
      says: `Delete the role "${old!.name}"`,
      before: { permissions: old!.permissions, people: old!.memberCount },
      after: { permissions: null },
      warning: FOR_GOOD,
    };
  },
  calls: ({ roleId }) => [{ method: "DELETE", path: `/team/roles/${roleId}` }],
});

/* ------------------------------------------------------------ members */

/** Someone who is on the team now, and no learner's helper account: those
 * are changed through learners_change. */
async function memberNow(
  { api, services }: LookContext,
  staffId: string,
): Promise<TeamMember> {
  const found = await findOnPages<TeamMember>(
    api,
    "/team/members",
    {},
    (page) => (page as TeamMemberListResponse).members,
    (one) => one.userId === staffId,
  );
  if (!found || (await services.learnersAmong([staffId])).size > 0)
    throw refuse(
      "NOT_ON_TEAM",
      "This is nobody on the team. invite brings someone in, by email.",
      404,
    );
  return found;
}
const shown = (member: TeamMember) =>
  `${member.name ?? "someone"} (${member.email})`;
const ofMember = z.strictObject({ staffId: id });
const roleIds = z.array(id).min(1).max(50);

const memberTitle = defineAction({
  ...academy,
  mode: "confirm",
  permission: "team.read",
  action: "member_title",
  does: 'Give someone on the team their own badge, like "Lead Engineer"; empty text takes it away.',
  example: { staffId: EXAMPLE, title: "Coach" },
  input: ofMember.extend(setTeamMemberTitleRequestSchema.shape),
  look: async (context, { staffId, title }) => {
    const member = await memberNow(context, staffId);
    return {
      says: `Change the badge of ${member.name ?? "a team member"}`,
      before: { badge: member.title },
      after: { badge: title || null },
      warning: "Learners see it beside the name in the course chats.",
    };
  },
  calls: ({ staffId, title }) => [
    { method: "PUT", path: `/team/members/${staffId}/title`, body: { title } },
  ],
});

const memberRoles = defineAction({
  ...role,
  permission: "role.assign",
  action: "member_roles",
  does: "Set the roles of someone on the team. roleIds is the whole new list: a role left out is taken away.",
  example: { staffId: EXAMPLE, roleIds: [EXAMPLE] },
  input: ofMember.extend({ roleIds }),
  look: async (context, input) => {
    const member = await memberNow(context, input.staffId);
    const [had, next] = await Promise.all([
      rolesOf(
        context,
        member.roles.map((one) => one.id),
      ),
      rolesOf(context, input.roleIds),
    ]);
    const [could, can] = [rightsOf(had), rightsOf(next)];
    return {
      says: `Change the roles of ${member.name ?? "a team member"}`,
      page: `Change the roles of ${shown(member)}`,
      // Both lists of rights: a role that grew after the ask is another ask.
      before: { roles: namesOf(had), rights: could, nextRights: can },
      after: {
        roles: namesOf(next),
        added: without(can, could),
        removed: without(could, can),
      },
      warning:
        "A role that is taken away also ends the AI apps they connected.",
    };
  },
  calls: ({ staffId, roleIds: next }) => [
    {
      method: "PUT",
      path: `/team/members/${staffId}/roles`,
      body: { roleIds: next },
    },
  ],
});

const memberRemove = defineAction({
  ...role,
  removes: true,
  permission: "team.remove",
  action: "member_remove",
  does: "Take someone off the team. They stay a learner.",
  example: { staffId: EXAMPLE },
  input: ofMember,
  look: async (context, { staffId }) => {
    const member = await memberNow(context, staffId);
    return {
      says: `Take ${member.name ?? "a team member"} off the team`,
      page: `Take ${shown(member)} off the team`,
      before: { roles: namesOf(member.roles) },
      after: { roles: null },
      warning: "They lose every staff right at once and stay a learner.",
    };
  },
  calls: ({ staffId }) => [
    { method: "DELETE", path: `/team/members/${staffId}` },
  ],
});

/* ------------------------------------------------------------ invites */

const invites = { ...role, permission: "team.invite" } as const;
const ofInvite = z.strictObject({ invitationId: id });

async function inviteNow(
  { api }: LookContext,
  invitationId: string,
): Promise<TeamInvitation> {
  const found = await findOnPages<TeamInvitation>(
    api,
    "/team/invitations",
    {},
    (page) => (page as TeamInvitationListResponse).invitations,
    (one) => one.id === invitationId,
  );
  if (!found) throw refuse("NOT_FOUND", "There is no such invite.", 404);
  return found;
}
const inviteOf = (invite: TeamInvitation, what: string) => ({
  says: `${what} ${maskEmail(invite.email)}`,
  page: `${what} ${invite.email}`,
});

const invite = defineAction({
  ...invites,
  action: "invite",
  does: "Invite people to the team by email with these roles. kind preapproved gives the roles at their first sign-in, without a link.",
  example: { emails: ["new.person@example.com"], roleIds: [EXAMPLE] },
  input: createTeamInvitationsRequestSchema
    .omit({ kind: true, notify: true })
    .extend({
      kind: createTeamInvitationsRequestSchema.shape.kind.optional(),
    }),
  look: async (context, input) => {
    const roles = await rolesOf(context, input.roleIds);
    return {
      says: `Invite ${input.emails.length} ${input.emails.length === 1 ? "person" : "people"} to the team as ${namesOf(roles).join(", ")}`,
      // Under another name than below, or the page would leave the line out.
      before: { nextRights: rightsOf(roles) },
      after: {
        emails: input.emails,
        roles: namesOf(roles),
        rights: rightsOf(roles),
        kind: input.kind ?? "invite",
        message: input.message ?? null,
      },
      warning:
        "Someone who already has an account gets these roles at once, a learner too.",
    };
  },
  calls: ({ kind, ...body }) => [
    {
      method: "POST",
      path: "/team/invitations",
      body: { ...body, kind: kind ?? "invite" },
    },
  ],
  failure: ([answer]) => {
    const { results } = answer as CreateTeamInvitationsResponse;
    const lost = results.flatMap(({ email, outcome, emailSent, error }) =>
      outcome === "failed"
        ? `${email}: ${error ?? "not invited"}`
        : outcome === "invited" && !emailSent
          ? `${email}: invited, but the email could not be sent`
          : [],
    );
    return lost.length ? lost.join("; ") : undefined;
  },
});

const inviteRoles = defineAction({
  ...invites,
  action: "invite_roles",
  does: "Change the roles an open invite gives. The list replaces the old one.",
  example: { invitationId: EXAMPLE, roleIds: [EXAMPLE] },
  input: ofInvite.extend({ roleIds }),
  look: async (context, input) => {
    const [old, next] = await Promise.all([
      inviteNow(context, input.invitationId),
      rolesOf(context, input.roleIds),
    ]);
    return {
      ...inviteOf(old, "Change the roles of the invite to"),
      before: {
        status: old.status,
        roles: namesOf(old.roles),
        nextRights: rightsOf(next),
      },
      after: { roles: namesOf(next), rights: rightsOf(next) },
    };
  },
  calls: ({ invitationId, roleIds: next }) => [
    {
      method: "PATCH",
      path: `/team/invitations/${invitationId}`,
      body: { roleIds: next },
    },
  ],
});

const inviteResend = defineAction({
  ...invites,
  proof: false,
  action: "invite_resend",
  does: "Send an open invite again.",
  example: { invitationId: EXAMPLE },
  input: ofInvite,
  look: async (context, { invitationId }) => {
    const old = await inviteNow(context, invitationId);
    return {
      ...inviteOf(old, "Send the invite again to"),
      before: { roles: namesOf(old.roles), status: old.status },
      after: { givesRoles: namesOf(old.roles) },
      warning: "The old link stops working.",
    };
  },
  calls: ({ invitationId }) => [
    { method: "POST", path: `/team/invitations/${invitationId}/resend` },
  ],
});

const inviteRevoke = defineAction({
  ...invites,
  removes: true,
  action: "invite_revoke",
  does: "Take an open invite back: its link stops working.",
  example: { invitationId: EXAMPLE },
  input: ofInvite,
  look: async (context, { invitationId }) => {
    const old = await inviteNow(context, invitationId);
    return {
      ...inviteOf(old, "Take back the invite to"),
      before: { status: old.status, roles: namesOf(old.roles) },
      after: { status: "revoked" },
    };
  },
  calls: ({ invitationId }) => [
    { method: "DELETE", path: `/team/invitations/${invitationId}` },
  ],
});

export const TEAM_ACTIONS = [
  taskAdd,
  taskFromMessage,
  taskEdit,
  taskForward,
  taskComment,
  taskCommentEdit,
  taskDelete,
  taskCommentDelete,
  roleAdd,
  roleEdit,
  roleDelete,
  memberTitle,
  memberRoles,
  memberRemove,
  invite,
  inviteRoles,
  inviteResend,
  inviteRevoke,
];
