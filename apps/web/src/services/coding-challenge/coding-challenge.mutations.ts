import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  ChallengeQuickCheckResponse,
  ImportChallengeRequest,
  PatternPickRequest,
} from "@veolms/contracts";
import { codingKeys } from "../coding-practice/coding-practice.keys";
import { challengeKeys } from "./coding-challenge.keys";
import { codingChallengeService } from "./coding-challenge.service";

/** Offline, a step the learner waits for fails at once and says so. */
const AT_ONCE = { networkMode: "always" } as const;

function invalidate(
  queryClient: QueryClient,
  keys: readonly (readonly unknown[])[],
) {
  for (const queryKey of keys) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

const afterStart = (slug: string) => [
  challengeKeys.me(slug),
  challengeKeys.patterns(slug),
  challengeKeys.mine(),
  challengeKeys.courses(),
];

export function useStartChallenge(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    mutationFn: () => codingChallengeService.start(slug),
    onSuccess: () => invalidate(qc, afterStart(slug)),
  });
}

export function useStartPhase(slug: string, phaseKey: string) {
  const qc = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    mutationFn: () => codingChallengeService.startPhase(slug, phaseKey),
    onSuccess: () => invalidate(qc, afterStart(slug)),
  });
}

/** Starting or finishing the check changes what every lab may show. */
function useQuickCheckStep(
  slug: string,
  step: (slug: string) => Promise<ChallengeQuickCheckResponse>,
) {
  const qc = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    mutationFn: () => step(slug),
    onSuccess: (data) => {
      qc.setQueryData(challengeKeys.quickCheck(slug), data);
      invalidate(qc, [
        challengeKeys.me(slug),
        challengeKeys.basics(slug),
        challengeKeys.assignments(),
        [...codingKeys.all, "practice"],
      ]);
    },
  });
}
export const useStartQuickCheck = (slug: string) =>
  useQuickCheckStep(slug, codingChallengeService.startQuickCheck);
export const useFinishQuickCheck = (slug: string) =>
  useQuickCheckStep(slug, codingChallengeService.finishQuickCheck);

export function useStartMock(slug: string, day: number) {
  const qc = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    mutationFn: () => codingChallengeService.startMock(slug, day),
    // The day's labs open with the clock.
    onSuccess: () =>
      invalidate(qc, [
        challengeKeys.me(slug),
        challengeKeys.assignments(),
        [...codingKeys.all, "practice"],
      ]),
  });
}

export function useLockPatternPick(assignmentId: string) {
  const qc = useQueryClient();
  return useMutation({
    ...AT_ONCE,
    mutationFn: (payload: PatternPickRequest) =>
      codingChallengeService.lockPatternPick(assignmentId, payload),
    onSuccess: () =>
      invalidate(qc, [
        codingKeys.practice(assignmentId),
        challengeKeys.assignment(assignmentId),
      ]),
  });
}

/** What a change of the challenge file or its state shows elsewhere. */
const afterFileChange = (courseId: string) => [
  challengeKeys.file(courseId),
  challengeKeys.overviews(),
  challengeKeys.course(courseId),
];

export function useImportChallenge(courseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: ImportChallengeRequest) =>
      codingChallengeService.importFile(courseId, payload),
    onSuccess: () => invalidate(qc, afterFileChange(courseId)),
  });
}

export function usePublishChallenge(courseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => codingChallengeService.publish(courseId),
    onSuccess: () => invalidate(qc, afterFileChange(courseId)),
  });
}

export function useUnpublishChallenge(courseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => codingChallengeService.unpublish(courseId),
    onSuccess: () => invalidate(qc, afterFileChange(courseId)),
  });
}
