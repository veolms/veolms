import {
  assignmentChallengeResponseSchema,
  challengeBasicsResponseSchema,
  challengeEnrolmentSchema,
  challengeMeResponseSchema,
  challengeMockStartSchema,
  challengeOverviewResponseSchema,
  challengePatternsResponseSchema,
  challengeQuickCheckResponseSchema,
  courseChallengeResponseSchema,
  importChallengeResponseSchema,
  myChallengesResponseSchema,
  patternPickResponseSchema,
  staffChallengeResponseSchema,
  type ImportChallengeRequest,
  type PatternPickRequest,
} from "@veolms/contracts";
import { api, getApiError } from "../../lib/api-client";
import { getDeviceTimeZone } from "../../lib/device-time-zone";
import { serverClockOffsetMs } from "../../quizzes/quizDraft";

const id = encodeURIComponent;
const bySlug = (slug: string) => `/challenges/${id(slug)}`;
const byCourse = (courseId: string) => `/courses/${id(courseId)}/challenge`;
const byAssignment = (assignmentId: string) =>
  `/coding-assignments/${id(assignmentId)}`;

/**
 * A refusal with what the API added to it: a challenge 409 carries the
 * `details` of its code (`CHALLENGE_ERROR_CODES` and the matching schema).
 */
export function getChallengeError(error: unknown) {
  const apiError = getApiError(error);
  const body = apiError.details as
    { error?: { details?: unknown } } | undefined;
  return { ...apiError, details: body?.error?.details };
}

/** The server's moment on this device's clock, which may be off. */
const onDeviceClock = (at: string | null, serverNow: string) =>
  at &&
  new Date(
    Date.parse(at) - serverClockOffsetMs(serverNow, Date.now()),
  ).toISOString();

export const codingChallengeService = {
  getOverview: async (slug: string) =>
    challengeOverviewResponseSchema.parse(await api.get<unknown>(bySlug(slug))),
  getMe: async (slug: string) => {
    const me = challengeMeResponseSchema.parse(
      await api.get<unknown>(`${bySlug(slug)}/me`, {
        params: { timeZone: getDeviceTimeZone() },
      }),
    );
    const { mock } = me;
    return mock
      ? {
          ...me,
          mock: { ...mock, endsAt: onDeviceClock(mock.endsAt, mock.serverNow) },
        }
      : me;
  },
  getBasics: async (slug: string) =>
    challengeBasicsResponseSchema.parse(
      await api.get<unknown>(`${bySlug(slug)}/basics`),
    ),
  getQuickCheck: async (slug: string) =>
    challengeQuickCheckResponseSchema.parse(
      await api.get<unknown>(`${bySlug(slug)}/quick-check`),
    ),
  startQuickCheck: async (slug: string) =>
    challengeQuickCheckResponseSchema.parse(
      await api.post<unknown>(`${bySlug(slug)}/quick-check`),
    ),
  finishQuickCheck: async (slug: string) =>
    challengeQuickCheckResponseSchema.parse(
      await api.post<unknown>(`${bySlug(slug)}/quick-check/finish`),
    ),
  getPatterns: async (slug: string) =>
    challengePatternsResponseSchema.parse(
      await api.get<unknown>(`${bySlug(slug)}/patterns/me`),
    ),
  listMine: async () =>
    myChallengesResponseSchema.parse(await api.get<unknown>("/challenges/me")),
  getCourseChallenge: async (courseId: string) =>
    courseChallengeResponseSchema.parse(
      await api.get<unknown>(`${byCourse(courseId)}/me`),
    ),
  getAssignmentChallenge: async (assignmentId: string) => {
    const { challenge } = assignmentChallengeResponseSchema.parse(
      await api.get<unknown>(`${byAssignment(assignmentId)}/challenge`),
    );
    return {
      challenge: challenge && {
        ...challenge,
        mockEndsAt: onDeviceClock(challenge.mockEndsAt, challenge.serverNow),
      },
    };
  },
  start: async (slug: string) =>
    challengeEnrolmentSchema.parse(
      await api.post<unknown>(`${bySlug(slug)}/start`),
    ),
  startPhase: async (slug: string, phaseKey: string) =>
    challengeEnrolmentSchema.parse(
      await api.post<unknown>(`${bySlug(slug)}/phases/${id(phaseKey)}/start`),
    ),
  startMock: async (slug: string, day: number) =>
    challengeMockStartSchema.parse(
      await api.post<unknown>(`${bySlug(slug)}/days/${day}/mock-start`),
    ),
  lockPatternPick: async (assignmentId: string, payload: PatternPickRequest) =>
    patternPickResponseSchema.parse(
      await api.post<unknown>(
        `${byAssignment(assignmentId)}/pattern-pick`,
        payload,
      ),
    ),
  getFile: async (courseId: string) =>
    staffChallengeResponseSchema.parse(
      await api.get<unknown>(byCourse(courseId)),
    ),
  importFile: async (courseId: string, payload: ImportChallengeRequest) =>
    importChallengeResponseSchema.parse(
      await api.put<unknown>(byCourse(courseId), payload),
    ),
  publish: async (courseId: string) =>
    importChallengeResponseSchema.parse(
      await api.post<unknown>(`${byCourse(courseId)}/publish`),
    ),
  unpublish: async (courseId: string) =>
    staffChallengeResponseSchema.parse(
      await api.post<unknown>(`${byCourse(courseId)}/unpublish`),
    ),
};
