import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CalendarConsent,
  CreateMeetingRequest,
  Meeting,
  MeetingNotify,
  MeetingPeopleResponse,
  UpdateMeetingRequest,
} from "@veolms/contracts";

import { api } from "../../lib/api-client";
import type { ApiError } from "../../lib/api-error";
import { nowOrNever } from "../../lib/nowOrNever";
import { authStore } from "../../store/auth.store";
import { workshopKeys } from "./workshops.keys";

/** Meetings: quick live rooms the team opens for the people they invite. */
export const meetingsService = {
  create: (payload: CreateMeetingRequest): Promise<Meeting> =>
    api.post<Meeting>("/meetings", payload),
  get: (meetingId: string): Promise<Meeting> =>
    api.get<Meeting>(`/meetings/${meetingId}`),
  update: (
    meetingId: string,
    payload: UpdateMeetingRequest,
  ): Promise<Meeting> => api.patch<Meeting>(`/meetings/${meetingId}`, payload),
  cancel: (meetingId: string): Promise<Meeting> =>
    api.post<Meeting>(`/meetings/${meetingId}/cancel`, {}),
  invite: (
    meetingId: string,
    userIds: string[],
    notify: MeetingNotify,
  ): Promise<Meeting> =>
    api.post<Meeting>(`/meetings/${meetingId}/invite`, { userIds, notify }),
  people: (search: string): Promise<MeetingPeopleResponse> =>
    api.get<MeetingPeopleResponse>("/meetings/people", { params: { search } }),
  calendarConsent: (): Promise<CalendarConsent> =>
    api.get<CalendarConsent>("/workshops/me/calendar"),
  setCalendarConsent: (autoAdd: boolean): Promise<CalendarConsent> =>
    api.put<CalendarConsent>("/workshops/me/calendar", { autoAdd }),
};

export const meetingKeys = {
  one: (meetingId: string) => ["meetings", meetingId] as const,
  people: (search: string) => ["meetings", "people", search] as const,
  calendarConsent: ["me", "calendar-consent"] as const,
};

export function useMeeting(meetingId: string | null) {
  return useQuery<Meeting, ApiError>({
    queryKey: meetingKeys.one(meetingId ?? "none"),
    queryFn: () => meetingsService.get(meetingId!),
    enabled: Boolean(meetingId),
    staleTime: 15_000,
  });
}

export function useMeetingPeople(search: string) {
  const query = search.trim();
  return useQuery<MeetingPeopleResponse, ApiError>({
    queryKey: meetingKeys.people(query),
    queryFn: () => meetingsService.people(query),
    enabled: query.length >= 2,
    staleTime: 60_000,
  });
}

/** Creating, editing or inviting refreshes the meeting and the lists. */
function useMeetingWrite<TInput>(run: (input: TInput) => Promise<Meeting>) {
  const queryClient = useQueryClient();
  return useMutation<Meeting, ApiError, TInput>({
    ...nowOrNever(async (input) => {
      const generation = authStore.getWriteGeneration();
      const meeting = await run(input);
      // Not for someone else who signed in while it was being saved.
      if (generation === authStore.getWriteGeneration())
        queryClient.setQueryData(meetingKeys.one(meeting.workshop.id), meeting);
      return meeting;
    }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workshopKeys.all });
    },
  });
}

export function useCreateMeeting() {
  return useMeetingWrite((payload: CreateMeetingRequest) =>
    meetingsService.create(payload),
  );
}

export function useUpdateMeeting() {
  return useMeetingWrite(
    (input: { meetingId: string; payload: UpdateMeetingRequest }) =>
      meetingsService.update(input.meetingId, input.payload),
  );
}

export function useCancelMeeting() {
  return useMeetingWrite((meetingId: string) =>
    meetingsService.cancel(meetingId),
  );
}

export function useInviteToMeeting() {
  return useMeetingWrite(
    (input: { meetingId: string; userIds: string[]; notify: MeetingNotify }) =>
      meetingsService.invite(input.meetingId, input.userIds, input.notify),
  );
}

export function useCalendarConsent(enabled = true) {
  return useQuery<CalendarConsent, ApiError>({
    queryKey: meetingKeys.calendarConsent,
    queryFn: () => meetingsService.calendarConsent(),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useSetCalendarConsent() {
  const queryClient = useQueryClient();
  return useMutation<CalendarConsent, ApiError, boolean>({
    ...nowOrNever((autoAdd) => meetingsService.setCalendarConsent(autoAdd)),
    onSuccess: (saved) =>
      queryClient.setQueryData(meetingKeys.calendarConsent, saved),
  });
}
