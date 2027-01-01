import {
  supportCategoryFitsKind,
  supportStatusFitsKind,
  type SupportEvent,
  type SupportPerson,
  type SupportRoutesResponse,
  type SupportTeamResponse,
  type SupportTicketCategory,
  type SupportTicketKind,
  type SupportTicketStaff,
  type SupportTicketStatus,
  type UpdateSupportRouteRequest,
  type UpdateSupportTicketRequest,
} from "@veolms/contracts";
import type { Database, SupportEventType } from "@veolms/database";
import type { Kysely } from "kysely";

import { createOutboxService } from "../../events/outbox.service.ts";
import { httpError } from "../../lib/errors.ts";
import { listPlatformPermissionHolders } from "../authorization/index.ts";
import { displayAvatarUrl } from "../avatars/index.ts";
import { noteCorrection } from "../veo-agent/index.ts";
import * as staffRepository from "./support-staff.repository.ts";
import { areRepeats } from "./support-repeats.ts";
import { supportRoutingRepository } from "./support-routing.ts";
import { iso, markdownToPlainText } from "./support.text.ts";

const notFound = () =>
  httpError(404, "SUPPORT_TICKET_NOT_FOUND", "We couldn't find this.");
const noteNotFound = () =>
  httpError(404, "SUPPORT_NOTE_NOT_FOUND", "This note is no longer here.");

interface PersonRow {
  id: string;
  display_name: string;
  username: string | null;
  avatar_data_url: string | null;
}

function person(row: PersonRow | undefined, id: string | null): SupportPerson {
  return {
    id: row?.id ?? id,
    name: row?.display_name ?? "Former team member",
    username: row?.username ?? null,
    avatarUrl: displayAvatarUrl(row?.avatar_data_url ?? null),
  };
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** A ticket the team just finished, as whoever tells its sender needs it. */
export interface FinishedTicket {
  id: string;
  number: number;
  kind: SupportTicketKind;
  category: SupportTicketCategory;
  title: string;
  userId: string;
  contactAllowed: boolean;
  finishedAt: Date;
}

/** Whether this status is the end of the road for this kind. */
export function isFinishedStatus(
  kind: SupportTicketKind,
  status: SupportTicketStatus,
): boolean {
  return status === (kind === "problem" ? "resolved" : "planned");
}

/**
 * What only the support team does: assign, prioritise, recategorise and
 * change the status of a ticket (each logged in its Activity), and edit,
 * pin or delete internal notes. Routes check `support.manage` first.
 */
export function createSupportStaffService({
  database,
}: {
  database: Kysely<Database>;
}) {
  const outbox = createOutboxService();

  async function teamIds(): Promise<string[]> {
    return await listPlatformPermissionHolders(database, "support.manage", 200);
  }

  /** The team's part of a ticket's detail: assignee, priority, Activity. */
  async function staffSection(
    ticket: {
      id: string;
      assignee_id: string | null;
      assigned_at: Date | null;
      priority: SupportTicketStaff["priority"];
    },
    viewerId: string,
  ): Promise<SupportTicketStaff> {
    const [events, canModerateNotes] = await Promise.all([
      staffRepository.listEvents(database, ticket.id),
      staffRepository.isAdmin(database, viewerId),
    ]);
    const mentioned = new Set<string>();
    if (ticket.assignee_id) mentioned.add(ticket.assignee_id);
    for (const event of events) {
      const assigneeId = text(event.data.assigneeId);
      if (assigneeId) mentioned.add(assigneeId);
    }
    const people = new Map(
      (await staffRepository.findPeople(database, [...mentioned])).map(
        (row) => [row.id, row],
      ),
    );
    return {
      assignee: ticket.assignee_id
        ? person(people.get(ticket.assignee_id), ticket.assignee_id)
        : null,
      assignedAt: ticket.assigned_at ? iso(ticket.assigned_at) : null,
      priority: ticket.priority,
      canModerateNotes,
      events: events.map((event): SupportEvent => {
        const assigneeId = text(event.data.assigneeId);
        return {
          id: event.id,
          type: event.type,
          createdAt: iso(event.created_at),
          actor: person(
            event.actor_id
              ? {
                  id: event.actor_id,
                  display_name: event.actor_name ?? "Former team member",
                  username: event.actor_username,
                  avatar_data_url: event.actor_avatar,
                }
              : undefined,
            event.actor_id,
          ),
          from: text(event.data.from),
          to: text(event.data.to),
          assignee: assigneeId
            ? person(people.get(assigneeId), assigneeId)
            : null,
          messageId: text(event.data.messageId),
        };
      }),
    };
  }

  /**
   * Changes what was asked, in one step, and logs each change. With the
   * row's other reports (`repeatIds`), all of them change or none. With what
   * the list showed (`seen`), only while that is still so. Assigning
   * someone else tells them once, by email and in the app. Returns the
   * ticket when this change finished it. An undo tells nobody.
   */
  async function updateTicket(
    staffId: string,
    ticketId: string,
    body: UpdateSupportTicketRequest,
  ): Promise<FinishedTicket | null> {
    if (body.assigneeId && !(await teamIds()).includes(body.assigneeId)) {
      throw httpError(
        400,
        "INVALID_ASSIGNEE",
        "Only members of the support team can be assigned.",
      );
    }
    const now = new Date();
    // Always locked in the same order, so two changes cannot block each other.
    const ids = [...new Set([ticketId, ...(body.repeatIds ?? [])])].sort();
    return await database.transaction().execute(async (trx) => {
      const tickets = [];
      for (const id of ids) {
        const ticket = await staffRepository.lockTicket(trx, id);
        if (!ticket) throw notFound();
        tickets.push(ticket);
      }
      // Someone took one of them, or wrote in it, since the row was drawn.
      if (ids.length > 1 && !(await areRepeats(trx, ids))) {
        throw httpError(
          409,
          "SUPPORT_REPEATS_CHANGED",
          "These reports have just changed. Look at the list again.",
        );
      }
      const ticket = tickets.find((item) => item.id === ticketId)!;
      // Repeats have the same values: what is true of one is true of each.
      const current = {
        status: ticket.status,
        assigneeId: ticket.assignee_id,
        priority: ticket.priority,
        category: ticket.category,
      };
      if (
        Object.entries(body.seen ?? {}).some(
          ([field, value]) => current[field as keyof typeof current] !== value,
        )
      ) {
        throw httpError(
          409,
          "SUPPORT_TICKET_CHANGED",
          "Someone else has just changed this. Look at the list again.",
        );
      }
      if (body.status && !supportStatusFitsKind(ticket.kind, body.status)) {
        throw httpError(
          400,
          "INVALID_STATUS",
          "This status does not apply here.",
        );
      }
      if (
        body.category &&
        !supportCategoryFitsKind(ticket.kind, body.category)
      ) {
        throw httpError(
          400,
          "INVALID_CATEGORY",
          "This category does not apply here.",
        );
      }

      // Repeats have the same values, so what changes on one does on each.
      const statusChanged = body.status && body.status !== ticket.status;
      const categoryChanged =
        body.category && body.category !== ticket.category;
      const priorityChanged =
        body.priority !== undefined && body.priority !== ticket.priority;
      const assigneeChanged =
        body.assigneeId !== undefined && body.assigneeId !== ticket.assignee_id;
      if (
        !statusChanged &&
        !categoryChanged &&
        !priorityChanged &&
        !assigneeChanged
      ) {
        return null;
      }

      if (categoryChanged || assigneeChanged) {
        for (const one of tickets) {
          await noteCorrection(trx, one, {
            category: body.category ?? one.category,
            assigneeId:
              body.assigneeId === undefined ? one.assignee_id : body.assigneeId,
            by: staffId,
            at: now,
            undo: Boolean(body.undo),
          });
        }
      }

      for (const id of ids) {
        const log = (type: SupportEventType, data: Record<string, unknown>) =>
          staffRepository.insertEvent(trx, {
            ticketId: id,
            actorId: staffId,
            type,
            data,
          });
        await staffRepository.updateTicketFields(trx, id, {
          ...(statusChanged
            ? {
                status: body.status,
                resolvedAt: body.status === "resolved" ? now : null,
              }
            : {}),
          ...(categoryChanged ? { category: body.category } : {}),
          ...(priorityChanged ? { priority: body.priority ?? null } : {}),
          ...(assigneeChanged
            ? {
                assignee: { id: body.assigneeId ?? null, by: staffId, at: now },
              }
            : {}),
        });
        if (assigneeChanged) {
          await log(body.assigneeId ? "assigned" : "unassigned", {
            assigneeId: body.assigneeId ?? ticket.assignee_id,
          });
        }
        if (statusChanged) {
          await log("status_changed", { from: ticket.status, to: body.status });
        }
        if (priorityChanged) {
          await log("priority_changed", {
            from: ticket.priority,
            to: body.priority ?? null,
          });
        }
        if (categoryChanged) {
          await log("category_changed", {
            from: ticket.category,
            to: body.category,
          });
        }
      }
      if (body.undo) return null;
      // Taking it yourself needs no message.
      if (assigneeChanged && body.assigneeId && body.assigneeId !== staffId) {
        const [assigner] = await staffRepository.findPeople(trx, [staffId]);
        await outbox.publish(trx, {
          type: "support.assigned",
          version: 1,
          dedupeKey: `support.assigned:${ticketId}:${body.assigneeId}:${now.getTime()}`,
          occurredAt: now,
          payload: {
            recipientUserId: body.assigneeId,
            ticketId,
            ticketNumber: Number(ticket.number),
            ticketKind: ticket.kind,
            ticketTitle: ticket.title.slice(0, 200),
            assignedByName: assigner?.display_name ?? "A team member",
          },
        });
      }
      if (!statusChanged || !isFinishedStatus(ticket.kind, body.status!)) {
        return null;
      }
      return {
        id: ticketId,
        number: Number(ticket.number),
        kind: ticket.kind,
        category: body.category ?? ticket.category,
        title: ticket.title,
        userId: ticket.user_id,
        contactAllowed: ticket.contact_allowed,
        finishedAt: now,
      };
    });
  }

  /** The support team for the assignee picker, the viewer first. */
  async function listTeam(viewerId: string): Promise<SupportTeamResponse> {
    const rows = await staffRepository.describeTeam(database, await teamIds());
    const members = rows.map((row) => ({
      ...person(row, row.id),
      id: row.id,
      roleLabel: row.role_name
        ? row.role_name.charAt(0).toUpperCase() + row.role_name.slice(1)
        : "Team",
      openReports: Number(row.open_reports),
      openFeedback: Number(row.open_feedback),
    }));
    members.sort(
      (left, right) =>
        Number(right.id === viewerId) - Number(left.id === viewerId),
    );
    return { members };
  }

  /** Who each category goes to; people who left the team are left out. */
  async function listRoutes(): Promise<SupportRoutesResponse> {
    const [rows, team, away] = await Promise.all([
      supportRoutingRepository.listRoutes(database),
      teamIds(),
      supportRoutingRepository.listAway(database),
    ]);
    const routes = new Map<string, SupportRoutesResponse["routes"][number]>();
    for (const row of rows) {
      if (!team.includes(row.user_id)) continue;
      const route = routes.get(row.category) ?? {
        category: row.category as SupportTicketCategory,
        userIds: [],
      };
      if (row.backup) route.backupId = row.user_id;
      else route.userIds.push(row.user_id);
      routes.set(row.category, route);
    }
    const awayIds = away.filter((id) => team.includes(id));
    return {
      routes: [...routes.values()],
      ...(awayIds.length > 0 ? { awayIds } : {}),
    };
  }

  async function setRoute(
    category: SupportTicketCategory,
    { userIds, backupId, seen }: UpdateSupportRouteRequest,
  ): Promise<SupportRoutesResponse> {
    const ids = [...new Set(userIds)];
    const team = await teamIds();
    await assertOnTeam(backupId ? [...ids, backupId] : ids, team);
    if (backupId && ids.includes(backupId)) {
      throw httpError(
        400,
        "SUPPORT_BACKUP_IS_OWNER",
        "The backup must be someone else than the owner.",
      );
    }
    await database
      .transaction()
      .execute((trx) =>
        supportRoutingRepository.replaceRoute(
          trx,
          category,
          ids,
          backupId,
          seen,
          team,
        ),
      );
    return await listRoutes();
  }

  async function assertOnTeam(ids: readonly string[], known?: string[]) {
    const team = known ?? (await teamIds());
    if (ids.some((id) => !team.includes(id))) {
      throw httpError(
        400,
        "INVALID_ASSIGNEE",
        "Only members of the support team can be assigned.",
      );
    }
  }

  /** Away: new tickets go to the backup. What they have stays theirs. */
  async function setAway(
    staffId: string,
    userId: string,
    away: boolean,
  ): Promise<SupportRoutesResponse> {
    await assertOnTeam([userId]);
    await supportRoutingRepository.setAway(database, userId, away, staffId);
    return await listRoutes();
  }

  /**
   * A note can be changed by whoever wrote it, or an admin. A reply went out
   * under its author's name, so only the author may reword it.
   */
  async function assertMayChange(
    staffId: string,
    message: { author_id: string | null; internal: boolean },
    action: "edit" | "delete",
  ) {
    if (message.author_id === staffId) return;
    if (
      (message.internal || action === "delete") &&
      (await staffRepository.isAdmin(database, staffId))
    ) {
      return;
    }
    throw httpError(
      403,
      "FORBIDDEN",
      message.internal
        ? "Only the note's author or an admin can change it."
        : action === "edit"
          ? "Only the author can edit a reply."
          : "Only the author or an admin can delete a reply.",
    );
  }

  async function editMessage(
    staffId: string,
    ticketId: string,
    messageId: string,
    content: string,
  ): Promise<void> {
    const trimmed = content.trim();
    await database.transaction().execute(async (trx) => {
      const note = await staffRepository.lockMessage(trx, ticketId, messageId);
      if (!note) throw noteNotFound();
      await assertMayChange(staffId, note, "edit");
      if (note.content === trimmed) return;
      await staffRepository.editMessage(trx, messageId, {
        content: trimmed,
        plainText: markdownToPlainText(trimmed),
        editorId: staffId,
        at: new Date(),
      });
    });
  }

  /** Anyone on the team may pin a note for the others. */
  async function pinNote(
    staffId: string,
    ticketId: string,
    messageId: string,
    pinned: boolean,
  ): Promise<void> {
    const now = new Date();
    await database.transaction().execute(async (trx) => {
      const note = await staffRepository.lockMessage(trx, ticketId, messageId);
      if (!note?.internal) throw noteNotFound();
      if (note.pinned === pinned) return;
      await staffRepository.pinNote(trx, messageId, pinned, now);
      await staffRepository.insertEvent(trx, {
        ticketId,
        actorId: staffId,
        type: pinned ? "note_pinned" : "note_unpinned",
        data: { messageId },
      });
    });
  }

  async function deleteMessage(
    staffId: string,
    ticketId: string,
    messageId: string,
  ): Promise<void> {
    const now = new Date();
    await database.transaction().execute(async (trx) => {
      const note = await staffRepository.lockMessage(trx, ticketId, messageId);
      if (!note) throw noteNotFound();
      await assertMayChange(staffId, note, "delete");
      await staffRepository.deleteMessage(trx, messageId, staffId, now);
      // Event types are a closed set: only notes have a delete event.
      if (note.internal) {
        await staffRepository.insertEvent(trx, {
          ticketId,
          actorId: staffId,
          type: "note_deleted",
          data: { messageId },
        });
      }
    });
  }

  async function assignedToMe(viewerId: string) {
    return await staffRepository.countAssignedTo(database, viewerId);
  }

  return {
    staffSection,
    updateTicket,
    listTeam,
    listRoutes,
    setRoute,
    setAway,
    editMessage,
    pinNote,
    deleteMessage,
    assignedToMe,
  };
}

export type SupportStaffService = ReturnType<typeof createSupportStaffService>;
