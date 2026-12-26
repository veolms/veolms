import type { ChatSenderRole, ChatStartDirectRequest } from "@veolms/contracts";
import { isAssistantUserId, isSystemNoticesUserId } from "@veolms/database";

import { createMessagesService } from "../messages/messages.service.ts";
import { encodeChatEvent } from "../realtime/chat-bus.ts";
import { directKey } from "../shared/chat.access.ts";
import { listPlatformPermissionHolders } from "../../authorization/index.ts";
import { ChatErrors } from "../shared/chat.errors.ts";
import { chatRoomIconUrl, presentPerson } from "../shared/chat.presenters.ts";
import { createRoomViews } from "../shared/chat.room-views.ts";
import type { ChatRuntime } from "../shared/chat.runtime.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const CANDIDATES_PER_COURSE = 20;
const CANDIDATE_COURSES = 10;
/** People a New chat search checks (each against the private-chat rules). */
const SEARCH_LIMIT = 25;

type FirstMessage = NonNullable<ChatStartDirectRequest["message"]>;

/**
 * Sends the first message into a chat just opened. When the send fails, a
 * chat this request created is removed again if it is still empty, so a
 * refused message leaves no empty chat (or request) behind, while a message
 * another request sent into it meanwhile is kept; an existing chat is left
 * as it was. `removeIfEmpty` must check emptiness itself, atomically.
 */
export async function sendIntoOpenedRoom<T>(
  created: boolean,
  send: () => Promise<T>,
  removeIfEmpty: () => Promise<unknown>,
  onCleanupFailed: (error: unknown) => void,
): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (created) await removeIfEmpty().catch(onCleanupFailed);
    throw error;
  }
}

/**
 * Private chats (CHAT_ROOM_PLAN.md §4.3, decision 1: "course peers").
 * Learner → learner chats start as a request the other person accepts,
 * declines or blocks; anything involving staff opens straight away.
 */
export function createDirectService(
  runtime: ChatRuntime,
  // The normal send path: same checks, realtime, pushes and receipts.
  messages: Pick<
    ReturnType<typeof createMessagesService>,
    "send"
  > = createMessagesService(runtime),
) {
  const { database, repository, access } = runtime;
  const views = createRoomViews(runtime);

  async function publish(event: Parameters<typeof encodeChatEvent>[0]) {
    try {
      await repository.publish(database, encodeChatEvent(event));
    } catch {
      // Best effort.
    }
  }

  /**
   * Tells both people's open streams about a chat, once, before its first
   * message is published, so the other person has joined it when it comes.
   * Only once a message is saved: a refused one announces nothing.
   */
  function announcer(roomId: string, userIds: [string, string]) {
    let announced = false;
    return async () => {
      if (announced) return;
      announced = true;
      await publish({ type: "added", roomId, userIds });
    };
  }

  async function staffRole(userId: string): Promise<ChatSenderRole> {
    if (await access.isManager(database, userId)) return "admin";
    if (await access.isPlatformModerator(database, userId)) return "staff";
    return "learner";
  }

  /**
   * Why `userId` may not open a new private chat with `peerId` (an existing
   * one always reopens); null when they may. The checks of start(), in the
   * same order, without the daily request limit.
   */
  async function newChatBlocker(
    userId: string,
    peerId: string,
    teamToTeam = false,
  ): Promise<"blocked" | "staffFirst" | "notAllowed" | null> {
    if ((await repository.blocksBetween(database, userId, peerId)).length > 0) {
      return "blocked";
    }
    // Two team members (a task being forwarded) need no learner rules.
    if (teamToTeam) return null;
    // Learners don't open chats with their instructors or admins: staff
    // write first (the chat then exists and the learner can reply).
    if (
      !(await access.isChatStaff(database, userId)) &&
      (await access.isChatStaff(database, peerId))
    ) {
      return "staffFirst";
    }
    if ((await staffRole(userId)) === "learner") {
      const restrictions = await repository.listActiveRestrictions(
        database,
        userId,
      );
      if (
        restrictions.some(
          (r) =>
            (r.type === "no_direct" || r.type === "ban") && r.room_id === null,
        )
      ) {
        return "notAllowed";
      }
    }
    const settings = await repository.getSettings(database);
    if (
      !(await access.directAllowed(
        database,
        settings.direct_policy,
        userId,
        peerId,
      ))
    ) {
      return "notAllowed";
    }
    return null;
  }

  return {
    /** Whether `userId` may write to `peerId` under the private-chat rules. */
    async mayWriteTo(userId: string, peerId: string) {
      return (
        peerId !== userId && (await newChatBlocker(userId, peerId)) === null
      );
    },

    /**
     * People matching a name, @username or e-mail whom `userId` may write
     * to; matched as New chat matches them.
     */
    async reachable(userId: string, term: string) {
      // shortcut: the closest 100 names, each checked in turn; filter in SQL
      // if a name is ever shared by more people than that.
      const found = await repository.searchPeople(
        database,
        term,
        userId,
        (await staffRole(userId)) !== "learner",
        100,
      );
      const people: typeof found = [];
      for (const person of found) {
        if ((await newChatBlocker(userId, person.id)) === null) {
          people.push(person);
        }
      }
      return people;
    },

    /**
     * A person's card: who they are, your chat with them, whether a new one
     * can start, and the groups you share. Only for someone you share a chat
     * with (or for chat staff), so it reveals nothing new.
     */
    async card(userId: string, peerId: string) {
      if (
        isAssistantUserId(peerId) &&
        !(await access.canUseAssistant(database, userId, peerId))
      ) {
        throw ChatErrors.userNotFound();
      }
      const peer = await repository.getPersonCard(database, peerId);
      if (!peer) throw ChatErrors.userNotFound();
      const [mine, theirs] = await Promise.all(
        [userId, peerId].map(async (id) =>
          views.visibleRoomIds(
            database,
            id,
            await repository.listActiveRestrictions(database, id),
          ),
        ),
      );
      const theirSet = new Set(theirs);
      const rows = await repository.listRoomsForUser(
        database,
        userId,
        mine!.filter((id) => theirSet.has(id)),
      );
      const groups = rows
        .filter((row) => row.kind !== "direct" && row.status !== "archived")
        .sort(
          (a, b) =>
            (b.last_message_at?.getTime() ?? 0) -
            (a.last_message_at?.getTime() ?? 0),
        );
      const self = peerId === userId;
      const direct = self
        ? undefined
        : await repository.findDirectRoom(database, directKey(userId, peerId));
      const directRoomId =
        direct && rows.some((row) => row.id === direct.id) ? direct.id : null;
      const settings = await repository.getSettings(database);
      if (
        groups.length === 0 &&
        !directRoomId &&
        !self &&
        !(await access.isChatStaff(database, userId)) &&
        !(await access.directAllowed(
          database,
          settings.direct_policy,
          userId,
          peerId,
        ))
      ) {
        throw ChatErrors.userNotFound();
      }
      const blocks = self
        ? []
        : await repository.blocksBetween(database, userId, peerId);
      const messageBlocked = self
        ? ("self" as const)
        : peer.is_deleted
          ? ("deleted" as const)
          : directRoomId
            ? null
            : await newChatBlocker(userId, peerId);
      return {
        person: {
          id: peer.id,
          name: peer.is_deleted ? "Deleted user" : peer.display_name,
          avatarUrl: peer.is_deleted ? null : peer.avatar_data_url,
          username: peer.is_deleted ? null : peer.username || null,
        },
        directRoomId,
        messageBlocked,
        // Same privacy rule as a chat's header, which only exists where a
        // private chat does or may: null when either hides it, or when you
        // may not message them.
        peerPresence:
          self || (messageBlocked !== null && !directRoomId)
            ? null
            : await views.presenceBetween(database, userId, peerId),
        blockedByMe: blocks.some((b) => b.blocker_id === userId),
        commonGroups: groups.slice(0, 20).map((row) => ({
          id: row.id,
          title:
            row.kind === "course"
              ? (row.course_title ?? row.title ?? "Course group")
              : (row.title ?? "Team"),
          iconUrl: chatRoomIconUrl(row),
        })),
      };
    },

    /**
     * Opens (or returns) the private chat with `peerId`, and sends `first`
     * into it when given.
     */
    async start(
      userId: string,
      peerId: string,
      first?: FirstMessage,
      options: { teamToTeam?: boolean } = {},
    ) {
      if (peerId === userId) throw ChatErrors.self();
      // Assistant chats open only through the assistant's own route, which
      // checks who may use it; here the assistant does not exist.
      if (
        isAssistantUserId(peerId) ||
        isAssistantUserId(userId) ||
        isSystemNoticesUserId(peerId) ||
        isSystemNoticesUserId(userId)
      ) {
        throw ChatErrors.userNotFound();
      }
      const [peer] = await repository.getPeople(database, [peerId]);
      if (!peer || peer.is_deleted) throw ChatErrors.userNotFound();

      const key = directKey(userId, peerId);
      const existing = await repository.findDirectRoom(database, key);
      if (existing) {
        const member = await repository.findMember(
          database,
          existing.id,
          userId,
        );
        if (member && (member.state !== "active" || member.deleted_at)) {
          await repository.updateMember(database, existing.id, userId, {
            state: "active",
            deleted_at: null,
          });
        }
        // A chat with no messages yet may be one another request just
        // opened and has not announced: announce it before this message.
        const message = first
          ? (
              await messages.send(userId, existing.id, first, {
                ...(existing.last_message_at === null && {
                  beforePublish: announcer(existing.id, [userId, peerId]),
                }),
              })
            ).message
          : undefined;
        const ctx = await views.assertCanRead(database, userId, existing.id);
        return {
          room: await views.detail(database, userId, ctx),
          created: false,
          ...(message && { message }),
        };
      }

      const blocker = await newChatBlocker(userId, peerId, options.teamToTeam);
      if (blocker === "blocked") throw ChatErrors.blocked();
      if (blocker === "staffFirst") throw ChatErrors.staffFirst();
      if (blocker === "notAllowed") throw ChatErrors.directNotAllowed();
      const userStaff = (await staffRole(userId)) !== "learner";
      const peerStaff = (await staffRole(peerId)) !== "learner";
      const settings = await repository.getSettings(database);

      // Learner ↔ learner: a request, limited per day.
      const isRequest = !options.teamToTeam && !userStaff && !peerStaff;
      if (isRequest) {
        const sent = await repository.countDirectRequestsSince(
          database,
          userId,
          new Date(Date.now() - DAY_MS),
        );
        if (sent >= settings.max_direct_requests_per_day)
          throw ChatErrors.directLimit();
      }

      const { room, created } = await repository.insertRoom(database, {
        id: crypto.randomUUID(),
        kind: "direct",
        direct_key: key,
        direct_status: isRequest ? "requested" : "accepted",
        requested_by: isRequest ? userId : null,
        created_by: userId,
      });
      const roomRow = room ?? (await repository.findDirectRoom(database, key));
      if (!roomRow) throw ChatErrors.roomNotFound();
      await repository.ensureMembers(database, [
        { roomId: roomRow.id, userId },
        {
          roomId: roomRow.id,
          userId: peerId,
          state: isRequest ? "pending" : "active",
        },
      ]);
      // Announced only once the first message is saved (a refused one
      // removes the chat unseen), and before that message is published, so
      // the other person's stream has joined the chat when it arrives.
      // Also when another request won the insert and has not announced yet:
      // a chat with no messages is announced by whoever sends into it.
      const announce =
        created || roomRow.last_message_at === null
          ? announcer(roomRow.id, [userId, peerId])
          : async () => {};
      const message = first
        ? (
            await sendIntoOpenedRoom(
              created,
              () =>
                messages.send(userId, roomRow.id, first, {
                  beforePublish: announce,
                }),
              () => repository.deleteRoomIfEmpty(database, roomRow.id),
              (error) =>
                runtime.logger.warn(
                  { err: error, roomId: roomRow.id },
                  "Chat left empty by a refused first message could not be removed",
                ),
            )
          ).message
        : undefined;
      await announce();
      const ctx = await views.assertCanRead(database, userId, roomRow.id);
      return {
        room: await views.detail(database, userId, ctx),
        created,
        ...(message && { message }),
      };
    },

    async accept(userId: string, roomId: string) {
      const ctx = await views.assertCanRead(database, userId, roomId);
      const { room } = ctx;
      if (room.kind !== "direct") throw ChatErrors.wrongRoomKind();
      if (room.direct_status === "requested" && room.requested_by !== userId) {
        const updated = await repository.acceptDirectRequest(database, roomId);
        if (updated) {
          await publish({
            type: "room",
            roomId,
            eventSeq: Number(updated.last_event_seq),
          });
        }
      }
      const fresh = await views.assertCanRead(database, userId, roomId);
      return { room: await views.detail(database, userId, fresh) };
    },

    /** Declining keeps the chat (read-only for the sender) without telling them. */
    async decline(userId: string, roomId: string) {
      const ctx = await views.assertCanRead(database, userId, roomId);
      const { room } = ctx;
      if (room.kind !== "direct") throw ChatErrors.wrongRoomKind();
      if (room.direct_status === "requested" && room.requested_by !== userId) {
        const updated = await repository.updateRoom(database, roomId, {
          direct_status: "declined",
        });
        await repository.updateMember(database, roomId, userId, {
          state: "left",
        });
        if (updated) {
          await publish({
            type: "room",
            roomId,
            eventSeq: Number(updated.last_event_seq),
          });
        }
        await publish({ type: "removed", roomId, userIds: [userId] });
      }
      return { ok: true as const };
    },

    /** "New chat": staff of your courses, and classmates where allowed. */
    async candidates(userId: string, search: string | undefined) {
      const settings = await repository.getSettings(database);
      const courseIds = await access.listedCourseIds(database, userId);
      // Platform staff: the courses whose groups are on.
      const list =
        courseIds === "all"
          ? (await repository.listCourseRoomIds(database, "all", false))
              .map((room) => room.course_id)
              .filter((id): id is string => Boolean(id))
          : courseIds;
      const courses = await repository.listCourseCreators(database, list);

      const staffIds = [
        ...new Set(
          courses
            .map((c) => c.creator_id)
            .filter((id): id is string => Boolean(id) && id !== userId),
        ),
      ];
      const staffPeople = (
        await repository.getPeople(database, staffIds)
      ).filter(
        (p) =>
          !p.is_deleted &&
          (!search ||
            p.display_name.toLowerCase().includes(search.toLowerCase()) ||
            Boolean(
              p.username
                ?.toLowerCase()
                .includes(search.trim().replace(/^@/, "").toLowerCase()),
            )),
      );

      const userStaff = (await staffRole(userId)) !== "learner";
      const classmateCourses = courses.slice(0, CANDIDATE_COURSES);
      const directAllowedByCourse = new Map<string, boolean>();
      for (const course of classmateCourses) {
        const room = await repository.findCourseRoom(database, course.id);
        directAllowedByCourse.set(
          course.id,
          settings.direct_policy === "course_peers" &&
            Boolean(room?.direct_messages_allowed) &&
            room?.status === "active",
        );
      }
      const classmates =
        settings.direct_policy === "off" && !userStaff
          ? []
          : await repository.listCourseClassmates(
              database,
              userId,
              classmateCourses
                .filter((c) => userStaff || directAllowedByCourse.get(c.id))
                .map((c) => c.id),
              search,
              CANDIDATES_PER_COURSE,
            );

      // A search looks through everyone, then keeps whom you may message:
      // platform staff reach anyone; others, the private-chat rules.
      const term = search?.trim() ?? "";
      let results: Array<
        ReturnType<typeof presentPerson> & {
          role: ChatSenderRole;
          title: string | null;
        }
      > = [];
      if (term.length >= 2) {
        // Learners search among whom they may message; staff, everyone.
        const among = userStaff
          ? undefined
          : {
              userIds: [
                ...new Set([
                  ...staffIds,
                  ...(await listPlatformPermissionHolders(
                    database,
                    "chat.moderate",
                    200,
                  )),
                ]),
              ],
              courseIds:
                settings.direct_policy === "course_peers"
                  ? classmateCourses
                      .filter((c) => directAllowedByCourse.get(c.id))
                      .map((c) => c.id)
                  : [],
            };
        const found = await repository.searchPeople(
          database,
          term,
          userId,
          userStaff,
          SEARCH_LIMIT,
          among,
        );
        const allowed: typeof found = [];
        for (const person of found) {
          if (
            await access.directAllowed(
              database,
              settings.direct_policy,
              userId,
              person.id,
            )
          ) {
            allowed.push(person);
          }
        }
        // Learners can't open a chat with staff (staff write first).
        const reachable = userStaff
          ? allowed
          : (
              await Promise.all(
                allowed.map(async (person) =>
                  (await access.isChatStaff(database, person.id))
                    ? null
                    : person,
                ),
              )
            ).filter(
              (person): person is (typeof allowed)[number] => person !== null,
            );
        results = await Promise.all(
          reachable.map(async (person) => ({
            ...presentPerson(person),
            role: await staffRole(person.id),
            title: person.team_title ?? null,
          })),
        );
      }

      return {
        results,
        // Staff appear for learners only once they have written (the chat
        // is then in the list); New chat offers them to staff only.
        staff: (userStaff ? staffPeople : []).map((p) => ({
          ...presentPerson(p),
          role: "instructor" as const,
          title: p.team_title ?? null,
        })),
        courses: classmateCourses.map((course) => ({
          courseId: course.id,
          title: course.title,
          directAllowed:
            userStaff || Boolean(directAllowedByCourse.get(course.id)),
          people: classmates
            .filter((c) => c.course_id === course.id)
            .map((c) => ({
              id: c.id,
              name: c.display_name,
              avatarUrl: c.avatar_data_url,
              username: c.username ?? null,
              role: "learner" as const,
            })),
        })),
      };
    },

    async listBlocked(userId: string) {
      const rows = await repository.listBlocked(database, userId);
      return {
        blocked: rows.map((row) => ({
          id: row.id,
          name: row.display_name,
          avatarUrl: row.avatar_data_url,
          blockedAt: row.created_at.toISOString(),
        })),
      };
    },

    async block(userId: string, targetId: string) {
      if (targetId === userId) throw ChatErrors.self();
      // Account notices (sign-in codes) must always arrive.
      if (isSystemNoticesUserId(targetId)) throw ChatErrors.noticesOnly();
      const [target] = await repository.getPeople(database, [targetId]);
      if (!target) throw ChatErrors.userNotFound();
      const key = directKey(userId, targetId);
      // An open request from them is declined at the same time. The chat is
      // held meanwhile, so a forwarded task cannot accept it in between.
      const room = await database.transaction().execute(async (trx) => {
        const found = await repository.findDirectRoom(trx, key);
        if (found) await repository.lockRoom(trx, found.id);
        await repository.block(trx, userId, targetId);
        const current = await repository.findDirectRoom(trx, key);
        if (
          current?.direct_status === "requested" &&
          current.requested_by === targetId
        ) {
          await repository.updateRoom(trx, current.id, {
            direct_status: "declined",
          });
        }
        return current;
      });
      if (room) {
        const updated = await repository.updateRoom(database, room.id, {});
        if (updated) {
          await publish({
            type: "room",
            roomId: room.id,
            eventSeq: Number(updated.last_event_seq),
          });
        }
      }
      return { ok: true as const };
    },

    async unblock(userId: string, targetId: string) {
      await repository.unblock(database, userId, targetId);
      const room = await repository.findDirectRoom(
        database,
        directKey(userId, targetId),
      );
      if (room) {
        const updated = await repository.updateRoom(database, room.id, {});
        if (updated) {
          await publish({
            type: "room",
            roomId: room.id,
            eventSeq: Number(updated.last_event_seq),
          });
        }
      }
      return { ok: true as const };
    },
  };
}

export type DirectService = ReturnType<typeof createDirectService>;
