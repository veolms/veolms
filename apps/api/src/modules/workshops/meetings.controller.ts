import type { FastifyReply, FastifyRequest } from "fastify";
import type {
  CreateMeetingRequest,
  InviteMeetingRequest,
  UpdateMeetingRequest,
} from "@veolms/contracts";

type InviteMeetingBody = InviteMeetingRequest;

import type { MeetingsService } from "./meetings.service.ts";

/** Meetings and the calendar consent: HTTP in, service call, result out. */
export function createMeetingsController(meetings: MeetingsService) {
  const meetingIdOf = (request: FastifyRequest) =>
    (request.params as { meetingId: string }).meetingId;
  const actorOf = (request: FastifyRequest) => ({
    userId: request.user!.id,
    name: request.user!.displayName || request.user!.username || "the team",
  });

  return {
    async create(request: FastifyRequest, reply: FastifyReply) {
      const meeting = await meetings.create(
        actorOf(request),
        request.body as CreateMeetingRequest,
      );
      return reply.status(201).send(meeting);
    },
    async people(request: FastifyRequest) {
      return await meetings.people(
        (request.query as { search: string }).search,
      );
    },
    async getOne(request: FastifyRequest) {
      return await meetings.get(meetingIdOf(request), request.user!.id);
    },
    async update(request: FastifyRequest) {
      return await meetings.update(
        meetingIdOf(request),
        request.user!.id,
        request.body as UpdateMeetingRequest,
      );
    },
    async cancel(request: FastifyRequest) {
      return await meetings.cancel(meetingIdOf(request), request.user!.id);
    },
    async invite(request: FastifyRequest) {
      return await meetings.invite(
        meetingIdOf(request),
        (request.body as InviteMeetingBody).userIds,
        actorOf(request),
        (request.body as InviteMeetingBody).notify ?? "calendar",
      );
    },
    async calendarConsent(request: FastifyRequest) {
      return await meetings.calendarConsent(request.user!.id);
    },
    async setCalendarConsent(request: FastifyRequest) {
      return await meetings.setCalendarConsent(
        request.user!.id,
        (request.body as { autoAdd: boolean }).autoAdd,
      );
    },
  };
}
