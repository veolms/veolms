import type {
  chatMemberListResponseSchema,
  chatRoomResponseSchema,
  ChatRoomDetail,
} from "@veolms/contracts";
import type { z } from "zod";
import { AppError } from "../../../lib/errors.ts";
import type { AppReader } from "../actions/act-as.ts";
import { queryOf } from "./read-job.ts";
import type { ReadToolServices } from "./tool-services.ts";

type Room = Pick<ChatRoomDetail, "id" | "kind" | "notices" | "peer">;

async function peopleIn(api: AppReader, room: Room): Promise<string[]> {
  if (room.kind === "direct") return room.peer ? [room.peer.id] : [];
  const ids: string[] = [];
  let cursor: string | undefined;
  do {
    const page = (await api.get(
      `/chat/rooms/${room.id}/members${queryOf({ limit: 100, cursor })}`,
    )) as z.infer<typeof chatMemberListResponseSchema>;
    ids.push(...page.members.map((member) => member.id));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return ids;
}

/**
 * A room whose words an AI app may read and write: everyone in it is staff
 * now. The chat itself calls everybody in a team group "staff", also a
 * learner someone added, so the people's real roles are looked up.
 */
export async function staffRoom(
  api: AppReader,
  { learnersAmong }: Pick<ReadToolServices, "learnersAmong">,
  roomId: string,
): Promise<ChatRoomDetail> {
  const { room } = (await api.get(`/chat/rooms/${roomId}`)) as z.infer<
    typeof chatRoomResponseSchema
  >;
  const people =
    room.kind === "course" || room.notices ? [] : await peopleIn(api, room);
  if (people.length === 0 || (await learnersAmong(people)).size > 0)
    throw new AppError(
      403,
      "LEARNER_ROOM",
      "Only chats where everyone is staff can be used here. Learners read or write in this one: the person opens it in ProCodrr.",
    );
  return room;
}
