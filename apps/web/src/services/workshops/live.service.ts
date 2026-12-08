import type {
  LiveJoinResponse,
  LiveRoomStatus,
  LiveSeat,
  LiveStream,
} from "@veolms/contracts";

import { api } from "../../lib/api-client";

const base = (workshopId: string, sessionId: string) =>
  `/workshops/${workshopId}/sessions/${sessionId}/live`;

/**
 * Live classes in our own room (live-classes/prd-v2/15). The API decides
 * who gets a live seat and who watches the class stream.
 */
export const liveClassService = {
  /** What joining would give, without joining (the page before "Join now"). */
  peek: (workshopId: string, sessionId: string) =>
    api.get<LiveJoinResponse>(base(workshopId, sessionId)),

  join: (workshopId: string, sessionId: string) =>
    api.post<LiveJoinResponse>(`${base(workshopId, sessionId)}/join`, {}),

  streamToken: (workshopId: string, sessionId: string) =>
    api.get<LiveStream>(`${base(workshopId, sessionId)}/stream-token`),

  status: (workshopId: string, sessionId: string) =>
    api.get<LiveRoomStatus>(`${base(workshopId, sessionId)}/status`),

  start: (workshopId: string, sessionId: string) =>
    api.post<LiveRoomStatus>(`${base(workshopId, sessionId)}/start`, {}),

  end: (workshopId: string, sessionId: string) =>
    api.post<LiveRoomStatus>(`${base(workshopId, sessionId)}/end`, {}),

  setSeatCap: (workshopId: string, sessionId: string, seatCap: number | null) =>
    api.put<LiveRoomStatus>(`${base(workshopId, sessionId)}/seat-cap`, {
      seatCap,
    }),

  setSeat: (
    workshopId: string,
    sessionId: string,
    userId: string,
    seat: LiveSeat,
  ) =>
    api.put<LiveRoomStatus>(
      `${base(workshopId, sessionId)}/participants/${userId}/seat`,
      { seat },
    ),

  remove: (workshopId: string, sessionId: string, userId: string) =>
    api.delete<LiveRoomStatus>(
      `${base(workshopId, sessionId)}/participants/${userId}`,
    ),
};
