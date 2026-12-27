import type {
  LiveClientEvent,
  LiveJoinRequest,
  LiveJoinResponse,
  LiveLocks,
  LiveModerateRequest,
  LiveModerateResponse,
  LiveRoomStatus,
  LiveSeat,
  LiveStream,
  LiveStreamSettingsRequest,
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

  join: (workshopId: string, sessionId: string, request: LiveJoinRequest) =>
    api.post<LiveJoinResponse>(`${base(workshopId, sessionId)}/join`, request),

  streamToken: (workshopId: string, sessionId: string) =>
    api.get<LiveStream>(`${base(workshopId, sessionId)}/stream-token`),

  status: (workshopId: string, sessionId: string) =>
    api.get<LiveRoomStatus>(`${base(workshopId, sessionId)}/status`),

  start: (workshopId: string, sessionId: string) =>
    api.post<LiveRoomStatus>(`${base(workshopId, sessionId)}/start`, {}),

  end: (workshopId: string, sessionId: string) =>
    api.post<LiveRoomStatus>(`${base(workshopId, sessionId)}/end`, {}),

  setStreamSettings: (
    workshopId: string,
    sessionId: string,
    change: LiveStreamSettingsRequest,
  ) => api.put<LiveRoomStatus>(`${base(workshopId, sessionId)}/stream`, change),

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

  /** Host: turn off one person's mic or camera, or every learner's. */
  moderate: (
    workshopId: string,
    sessionId: string,
    request: LiveModerateRequest,
  ) =>
    api.post<LiveModerateResponse>(
      `${base(workshopId, sessionId)}/moderate`,
      request,
    ),

  /** Host: what learners on the call may use. */
  setLocks: (workshopId: string, sessionId: string, locks: LiveLocks) =>
    api.put<LiveRoomStatus>(`${base(workshopId, sessionId)}/locks`, locks),

  /** Problems on this page, for the server log. */
  report: (workshopId: string, sessionId: string, events: LiveClientEvent[]) =>
    api.post<{ ok: true }>(`${base(workshopId, sessionId)}/events`, {
      events,
    }),
};
