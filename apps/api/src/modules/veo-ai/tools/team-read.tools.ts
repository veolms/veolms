/** Tasks, the team, workshops and meetings for an AI app: staff by name,
 * learners by code, no word a learner wrote and no link into a class. */
import {
  liveRoomStatusSchema,
  liveSessionStateSchema,
  meetingLinkAccessSchema,
  permissionSchema,
  taskCategorySchema,
  taskListQuerySchema,
  taskPrioritySchema,
  taskScopeSchema,
  taskStatusSchema,
  teamInvitationKindSchema,
  teamInvitationListQuerySchema,
  teamInvitationStatusSchema,
  teamMemberStatusSchema,
  workshopAdminTabSchema,
  workshopAudienceSchema,
  workshopKindSchema,
  workshopPublishCheckSchema,
  workshopRegistrantSourceSchema,
  workshopResourceSchema,
  workshopSessionDeliverySchema,
  workshopSessionStateSchema,
  workshopStatusSchema,
  type Meeting,
  type TaskDetailResponse,
  type TaskListResponse,
  type TaskPerson,
  type TaskStatsResponse,
  type TaskSummary,
  type TaskTeamResponse,
  type TeamInvitationListResponse,
  type TeamMemberListResponse,
  type TeamRoleListResponse,
  type WorkshopAdmin,
  type WorkshopAdminListResponse,
  type WorkshopCourseSectionsResponse,
  type WorkshopRegistrantsResponse,
} from "@veolms/contracts";
import { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import { maskEmail } from "../../team/invitations/invitation-token.ts";
import type { AppReader } from "../actions/act-as.ts";
import { byId, queryOf, readsBehind } from "./read-job.ts";
import { lockedCursor, openCursor } from "./learner-codes.ts";
import { messageKey } from "./staff-messages.repository.ts";
import { staffRoom } from "./staff-rooms.ts";
import type { ReadToolServices } from "./tool-services.ts";

const defineRead = readsBehind("team_read");

const EXAMPLE = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11";
const id = z.uuid();
const time = z.string();
const nothing = z.strictObject({});
const taskId = z.string().regex(/^\d{1,18}$/u);
const nextCursor = z.string().nullable();

/* -------------------------------------------------------------- tasks */

/**
 * Those of these tasks whose words an AI app may read. One made from a chat
 * message starts with that message as its title: a learner may have written
 * it, unless everyone in that chat is staff and staff wrote the message.
 */
export async function readableTasks(
  api: AppReader,
  services: Pick<ReadToolServices, "learnersAmong" | "writtenByStaff">,
  tasks: readonly TaskSummary[],
): Promise<Set<string>> {
  const rooms = new Map<string, boolean>();
  for (const { source } of tasks)
    if (source.roomId && !rooms.has(source.roomId))
      rooms.set(
        source.roomId,
        await staffRoom(api, services, source.roomId).then(
          () => true,
          (error: unknown) => {
            // Refused, or a chat this person cannot open: not readable.
            if (error instanceof AppError && error.statusCode < 500)
              return false;
            throw error;
          },
        ),
      );
  const from = ({ source: { roomId, seq } }: TaskSummary) =>
    roomId && seq !== null && rooms.get(roomId) ? { roomId, seq } : null;
  const byStaff = await services.writtenByStaff(
    tasks.flatMap((task) => from(task) ?? []),
  );
  return new Set(
    tasks
      .filter((task) => {
        if (task.source.kind !== "chat") return true;
        const message = from(task);
        return message && byStaff.has(messageKey(message));
      })
      .map((task) => task.id),
  );
}

/** Staff are named; someone who is only a learner by now is not. */
const staffAs = (
  person: TaskPerson | null,
  learners: ReadonlySet<string>,
): { staffId: string | null; staffName: string | null } =>
  person && !learners.has(person.id)
    ? { staffId: person.id, staffName: person.name }
    : { staffId: null, staffName: null };

const staffFields = {
  staffId: id.nullable(),
  staffName: z.string().nullable(),
};

const taskRow = z.object({
  taskId: z.string(),
  title: z.string().nullable(),
  /** It came from a chat with learners: its words are in ProCodrr only. */
  hidden: z.boolean(),
  status: taskStatusSchema,
  priority: taskPrioritySchema,
  category: taskCategorySchema.nullable(),
  dueOn: z.string().nullable(),
  overdue: z.boolean(),
  stuck: z.boolean(),
  /** Who works on it. */
  assignee: z.object(staffFields),
  createdBy: z.object(staffFields),
  comments: z.number(),
  files: z.number(),
  createdAt: time,
  lastActivityAt: time,
});

const peopleOf = (task: TaskSummary) =>
  [task.assignee, task.createdBy].flatMap((one) => one?.id ?? []);

const taskAs = (
  task: TaskSummary,
  readable: ReadonlySet<string>,
  learners: ReadonlySet<string>,
) => ({
  ...task,
  taskId: task.id,
  title: readable.has(task.id) ? task.title : null,
  hidden: !readable.has(task.id),
  assignee: staffAs(task.assignee, learners),
  createdBy: staffAs(task.createdBy, learners),
  comments: task.commentCount,
  files: task.attachmentCount,
});

/* --------------------------------------------------------------- team */

const roleRow = z.object({ roleId: id, roleName: z.string() });
const rolesAs = (roles: readonly { id: string; name: string }[]) =>
  roles.map((role) => ({ roleId: role.id, roleName: role.name }));

/* ---------------------------------------------------------- workshops */

const sessionRow = z.object({
  sessionId: id,
  title: z.string().nullable(),
  startsAt: time,
  endsAt: time,
  timeZone: z.string(),
  delivery: workshopSessionDeliverySchema,
  hasJoinLink: z.boolean(),
  hasPasscode: z.boolean(),
  hasRecording: z.boolean(),
  state: workshopSessionStateSchema,
  liveState: liveSessionStateSchema,
});
const sessionAs = (session: WorkshopAdmin["sessions"][number]) => ({
  ...session,
  sessionId: session.id,
  hasJoinLink: session.joinUrl !== null,
  hasPasscode: session.passcode !== null,
  hasRecording: session.recordingMediaId !== null,
});

const ofWorkshop = z.strictObject({ workshopId: id });
const workshops = { permission: "workshop.read", platformWide: true } as const;

/** How many more pages a search of tasks looks through. */
const SEARCH_PAGES = 9;

export const TEAM_READS = [
  defineRead({
    action: "tasks",
    does: "The team's tasks: mine, given by this person, or the whole team's; search gives the first 30 that hold these words. A task made from a chat with learners has no title here.",
    example: { status: "open" },
    input: taskListQuerySchema
      .omit({ roomId: true, limit: true })
      .extend({
        scope: taskScopeSchema.optional(),
        sort: taskListQuerySchema.shape.sort.unwrap().optional(),
      })
      .partial(),
    output: z.object({ tasks: z.array(taskRow), nextCursor }),
    permission: null,
    read: async (api, input, { services }) => {
      const pageAt = async (cursor: typeof input.cursor) => {
        const page = (await api.get(
          `/tasks${queryOf({ ...input, cursor, limit: 30 })}`,
        )) as TaskListResponse;
        return {
          ...page,
          readable: await readableTasks(api, services, page.items),
        };
      };
      let page = await pageAt(input.cursor);
      if (input.search) {
        // Found by words that are hidden here: neither the rows nor a next page
        // may give them away.
        const found = page.items.filter((task) => page.readable.has(task.id));
        const readable = page.readable;
        for (
          let turn = 0;
          turn < SEARCH_PAGES && found.length < 30 && page.nextCursor;
          turn += 1
        ) {
          page = await pageAt(page.nextCursor);
          for (const task of page.items)
            if (page.readable.has(task.id)) {
              found.push(task);
              readable.add(task.id);
            }
        }
        page = {
          ...page,
          items: found.slice(0, 30),
          nextCursor: null,
          readable,
        };
      }
      const { readable } = page;
      const learners = await services.learnersAmong(
        page.items.flatMap(peopleOf),
      );
      return {
        nextCursor: page.nextCursor,
        tasks: page.items.map((task) => taskAs(task, readable, learners)),
      };
    },
  }),
  defineRead({
    action: "open_task",
    does: "One task with its text and comments.",
    example: { taskId: "42" },
    input: z.strictObject({ taskId }),
    output: taskRow.extend({
      description: z.string().nullable(),
      canChange: z.boolean(),
      comments: z.array(
        z.object({
          commentId: id,
          ...staffFields,
          text: z.string().nullable(),
          files: z.number(),
          createdAt: time,
        }),
      ),
    }),
    permission: null,
    read: async (api, { taskId: wanted }, { services }) => {
      const detail = (await api.get(`/tasks/${wanted}`)) as TaskDetailResponse;
      const readable = await readableTasks(api, services, [detail.task]);
      const learners = await services.learnersAmong([
        ...peopleOf(detail.task),
        ...detail.comments.flatMap((one) => one.author?.id ?? []),
      ]);
      return {
        ...taskAs(detail.task, readable, learners),
        description: readable.has(detail.task.id) ? detail.description : null,
        canChange: detail.canChange,
        comments: detail.comments.map((one) => {
          const staff = staffAs(one.author, learners);
          return {
            ...one,
            ...staff,
            commentId: one.id,
            text: staff.staffId ? one.content : null,
            files: one.attachments.length,
          };
        }),
      };
    },
  }),
  defineRead({
    action: "task_stats",
    does: "How many tasks are open, late or stuck, and for the team also per person.",
    example: { scope: "team" as const },
    input: z.strictObject({ scope: taskScopeSchema.optional() }),
    output: z.object({
      todo: z.number(),
      doing: z.number(),
      done: z.number(),
      overdue: z.number(),
      stuck: z.number(),
      people: z.array(
        z.object({
          ...staffFields,
          todo: z.number(),
          doing: z.number(),
          overdue: z.number(),
          stuck: z.number(),
        }),
      ),
    }),
    permission: null,
    read: async (api, input, { services }) => {
      const stats = (await api.get(
        `/tasks/stats${queryOf(input)}`,
      )) as TaskStatsResponse;
      const people = stats.people ?? [];
      const learners = await services.learnersAmong(
        people.map((one) => one.person.id),
      );
      return {
        ...stats,
        people: people.map((one) => ({
          ...one,
          ...staffAs(one.person, learners),
        })),
      };
    },
  }),
  defineRead({
    action: "task_people",
    does: "Who a task can be given to.",
    example: {},
    input: nothing,
    output: z.object({
      people: z.array(z.object({ staffId: id, staffName: z.string() })),
    }),
    permission: null,
    read: async (api, _input, { services }) => {
      const { people } = (await api.get("/tasks/team")) as TaskTeamResponse;
      const learners = await services.learnersAmong(
        people.map((one) => one.id),
      );
      return {
        people: people
          .map((one) => staffAs(one, learners))
          .filter((one) => one.staffId),
      };
    },
  }),
  defineRead({
    action: "roles",
    does: "The staff roles, what each may do, and how many people have it.",
    example: {},
    input: nothing,
    output: z.object({
      customRolesEnabled: z.boolean(),
      roles: z.array(
        roleRow.extend({
          description: z.string().nullable(),
          isSystem: z.boolean(),
          permissions: z.array(permissionSchema),
          memberCount: z.number(),
        }),
      ),
    }),
    permission: "role.read",
    platformWide: true,
    read: async (api) => {
      const { roles, customRolesEnabled } = (await api.get(
        "/team/roles",
      )) as TeamRoleListResponse;
      return {
        customRolesEnabled,
        roles: roles.map((role) => ({
          ...role,
          roleId: role.id,
          roleName: role.name,
          permissions: role.permissions.toSorted(),
        })),
      };
    },
  }),
  defineRead({
    action: "members",
    does: "The people on the team with their roles. A helper account stands under its learner code.",
    example: {},
    input: z.strictObject({ cursor: z.string().max(512).optional() }),
    output: z.object({
      nextCursor,
      members: z.array(
        z.object({
          ...staffFields,
          learnerId: id.nullable(),
          invitationId: id.nullable(),
          status: teamMemberStatusSchema,
          emailHint: z.string().nullable(),
          title: z.string().nullable(),
          roles: z.array(roleRow),
          lastActiveAt: time.nullable(),
        }),
      ),
    }),
    permission: "team.read",
    platformWide: true,
    read: async (api, input, { services }) => {
      const page = (await api.get(
        `/team/members${queryOf({ cursor: openCursor(input.cursor), limit: 50 })}`,
      )) as TeamMemberListResponse;
      const learners = await services.learnersAmong(
        page.members.flatMap((one) => one.userId ?? []),
      );
      return {
        nextCursor: lockedCursor(page.nextCursor),
        members: page.members.map((one) => {
          const isLearner = one.userId !== null && learners.has(one.userId);
          return {
            ...one,
            staffId: isLearner ? null : one.userId,
            staffName: isLearner ? null : one.name,
            learnerId: isLearner ? one.userId : null,
            emailHint: isLearner || !one.email ? null : maskEmail(one.email),
            roles: rolesAs(one.roles),
          };
        }),
      };
    },
  }),
  defineRead({
    action: "invitations",
    does: "Invites to the team and what became of them.",
    example: { status: "pending" as const },
    input: z.strictObject({
      status: teamInvitationListQuerySchema.shape.status.unwrap().optional(),
      cursor: z.string().max(512).optional(),
    }),
    output: z.object({
      nextCursor,
      invitations: z.array(
        z.object({
          invitationId: id,
          emailHint: z.string(),
          kind: teamInvitationKindSchema,
          status: teamInvitationStatusSchema,
          roles: z.array(roleRow),
          expiresAt: time,
          lastSentAt: time.nullable(),
          createdAt: time,
        }),
      ),
    }),
    permission: "team.read",
    platformWide: true,
    read: async (api, input) => {
      const page = (await api.get(
        `/team/invitations${queryOf({ ...input, limit: 50 })}`,
      )) as TeamInvitationListResponse;
      return {
        nextCursor: page.nextCursor,
        invitations: page.invitations.map((one) => ({
          ...one,
          invitationId: one.id,
          emailHint: maskEmail(one.email),
          roles: rolesAs(one.roles),
        })),
      };
    },
  }),
  defineRead({
    ...workshops,
    action: "workshops",
    does: "Workshops, or meetings, of one tab with their dates, price and how many people are in.",
    example: { tab: "upcoming" as const },
    input: z.strictObject({
      tab: workshopAdminTabSchema.optional(),
      search: z.string().trim().min(1).max(120).optional(),
    }),
    output: z.object({
      workshops: z.array(
        z.object({
          workshopId: id,
          kind: workshopKindSchema,
          title: z.string(),
          status: workshopStatusSchema,
          hostName: z.string(),
          courseTitle: z.string().nullable(),
          audience: workshopAudienceSchema,
          priceMinor: z.number().nullable(),
          currency: z.string(),
          capacity: z.number().nullable(),
          sessionCount: z.number(),
          nextSessionAt: time.nullable(),
          live: z.boolean(),
          registrationCount: z.number(),
          invitedCount: z.number(),
          joinedCount: z.number(),
        }),
      ),
      counts: z.object({
        upcoming: z.number(),
        past: z.number(),
        drafts: z.number(),
        cancelled: z.number(),
        meetings: z.number(),
      }),
    }),
    read: async (api, input) => {
      const { items, counts } = (await api.get(
        `/workshops/admin${queryOf(input)}`,
      )) as WorkshopAdminListResponse;
      return {
        counts,
        workshops: items.map((one) => ({
          ...one,
          workshopId: one.id,
          hostName: one.host.name,
        })),
      };
    },
  }),
  defineRead({
    ...workshops,
    action: "open_workshop",
    does: "One workshop with its text and classes. Links and passcodes to join are in ProCodrr only.",
    example: { workshopId: EXAMPLE },
    input: ofWorkshop,
    output: z.object({
      workshopId: id,
      kind: workshopKindSchema,
      slug: z.string(),
      title: z.string(),
      summary: z.string().nullable(),
      description: z.string().nullable(),
      status: workshopStatusSchema,
      hostId: id,
      hostName: z.string(),
      courseId: id.nullable(),
      courseTitle: z.string().nullable(),
      priceMinor: z.number().nullable(),
      currency: z.string(),
      capacity: z.number().nullable(),
      cancelReason: z.string().nullable(),
      registrationCount: z.number(),
      sessions: z.array(sessionRow),
      resources: z.array(workshopResourceSchema),
      publishedAt: time.nullable(),
    }),
    read: async (api, { workshopId }) => {
      const workshop = (await api.get(
        `/workshops/admin/${workshopId}`,
      )) as WorkshopAdmin;
      return {
        ...workshop,
        workshopId,
        hostId: workshop.host.userId,
        hostName: workshop.host.name,
        sessions: workshop.sessions.map(sessionAs),
      };
    },
  }),
  defineRead({
    ...workshops,
    action: "publish_check",
    does: "What a workshop still needs before it can be published.",
    example: { workshopId: EXAMPLE },
    input: ofWorkshop,
    output: workshopPublishCheckSchema,
    read: (api, { workshopId }) =>
      api.get(`/workshops/admin/${workshopId}/publish-check`),
  }),
  defineRead({
    ...workshops,
    action: "workshop_sections",
    does: "The sections of the workshop's course, for where a recording goes.",
    example: { workshopId: EXAMPLE },
    input: ofWorkshop,
    output: z.object({
      sections: z.array(z.object({ sectionId: id, title: z.string() })),
    }),
    read: async (api, { workshopId }) => {
      const { items } = (await api.get(
        `/workshops/admin/${workshopId}/course-sections`,
      )) as WorkshopCourseSectionsResponse;
      return {
        sections: items.map((one) => ({ ...one, sectionId: one.id })),
      };
    },
  }),
  defineRead({
    ...workshops,
    action: "registrants",
    does: "Who is in a workshop, by code: how they got the seat and which classes they joined.",
    example: { workshopId: EXAMPLE },
    input: ofWorkshop.extend({ page: z.number().int().positive().optional() }),
    output: z.object({
      total: z.number(),
      registrants: z.array(
        z.object({
          learnerId: id,
          source: workshopRegistrantSourceSchema,
          orderId: id.nullable(),
          registeredAt: time,
          joinedSessionIds: z.array(id),
          declinedAt: time.nullable(),
        }),
      ),
    }),
    read: async (api, { workshopId, page }) => {
      const { items, total } = (await api.get(
        `/workshops/admin/${workshopId}/registrants${queryOf({ page })}`,
      )) as WorkshopRegistrantsResponse;
      return {
        total,
        registrants: items.map((one) => ({ ...one, learnerId: one.userId })),
      };
    },
  }),
  defineRead({
    ...workshops,
    action: "meeting",
    does: "One meeting: when it is and who is invited, learners by code.",
    example: { meetingId: EXAMPLE },
    input: z.strictObject({ meetingId: id }),
    output: z.object({
      meetingId: id,
      sessionId: id,
      title: z.string(),
      status: workshopStatusSchema,
      linkAccess: meetingLinkAccessSchema,
      hostName: z.string(),
      sessions: z.array(sessionRow),
      people: z.array(z.object({ ...staffFields, learnerId: id.nullable() })),
    }),
    read: async (api, { meetingId }, { services }) => {
      const { workshop, sessionId, invitees } = (await api.get(
        `/meetings/${meetingId}`,
      )) as Meeting;
      const learners = await services.learnersAmong(
        invitees.map((one) => one.userId),
      );
      return {
        ...workshop,
        meetingId,
        sessionId,
        hostName: workshop.host.name,
        sessions: workshop.sessions.map(sessionAs),
        people: byId(invitees, (one) => one.userId).map((one) => {
          const isLearner = learners.has(one.userId);
          return {
            staffId: isLearner ? null : one.userId,
            staffName: isLearner ? null : one.name,
            learnerId: isLearner ? one.userId : null,
          };
        }),
      };
    },
  }),
  defineRead({
    ...workshops,
    action: "live_status",
    does: "Whether a class or meeting in our own room is running, and how many are in it.",
    example: { workshopId: EXAMPLE, sessionId: EXAMPLE },
    input: ofWorkshop.extend({ sessionId: id }),
    output: liveRoomStatusSchema.omit({ node: true }).strip(),
    read: (api, { workshopId, sessionId }) =>
      api.get(`/workshops/${workshopId}/sessions/${sessionId}/live/status`),
  }),
];
