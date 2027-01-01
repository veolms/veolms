import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { getApiError } from "../../lib/api-error";
import { challengeKeys } from "./coding-challenge.keys";
import { codingChallengeService } from "./coding-challenge.service";

/** A 4xx answer will not change on a retry (no access, no challenge). */
function retryUnlessRefused(count: number, error: unknown) {
  const status = getApiError(error).status;
  return count < 2 && !(status >= 400 && status < 500);
}

/** While our server checks an answer; the learner may have left its page. */
const ASK_AGAIN_MS = 5_000;

const READ = { staleTime: 30_000, retry: retryUnlessRefused };

/** The public page about a challenge. */
export function useChallengeOverview(slug: string | null | undefined) {
  return useQuery({
    ...READ,
    queryKey: challengeKeys.overview(slug ?? "none"),
    queryFn: () => codingChallengeService.getOverview(slug!),
    enabled: Boolean(slug),
  });
}

/** The learner's home and track. Signed in only. */
export function useChallengeMe(
  slug: string | null | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery({
    ...READ,
    queryKey: challengeKeys.me(slug ?? "none"),
    queryFn: () => codingChallengeService.getMe(slug!),
    refetchInterval: ({ state }) =>
      state.data?.dayPlan.some((day) =>
        day.items.some((item) => item.state === "pending_check"),
      )
        ? ASK_AGAIN_MS
        : false,
    enabled: Boolean(slug) && (options?.enabled ?? true),
  });
}

/** The course before Day 1, as the first stage. */
export function useChallengeBasics(
  slug: string | null | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery({
    ...READ,
    queryKey: challengeKeys.basics(slug ?? "none"),
    queryFn: () => codingChallengeService.getBasics(slug!),
    // The learner may come back from joining that course.
    refetchOnMount: "always",
    enabled: Boolean(slug) && (options?.enabled ?? true),
  });
}

export function useQuickCheck(
  slug: string | null | undefined,
  options?: { enabled?: boolean },
) {
  const queryClient = useQueryClient();
  const check = useQuery({
    ...READ,
    queryKey: challengeKeys.quickCheck(slug ?? "none"),
    queryFn: () => codingChallengeService.getQuickCheck(slug!),
    enabled: Boolean(slug) && (options?.enabled ?? true),
    refetchInterval: ({ state }) =>
      state.data?.running?.questions.some(
        (question) => question.state === "pending_check",
      )
        ? ASK_AGAIN_MS
        : false,
  });
  const passed = check.data?.status === "passed";
  // The last pass opens Day 1: the home must not go on showing it closed.
  useEffect(() => {
    if (slug && passed)
      void queryClient.invalidateQueries({ queryKey: challengeKeys.me(slug) });
  }, [queryClient, slug, passed]);
  return check;
}

export function useChallengePatterns(slug: string | null | undefined) {
  return useQuery({
    ...READ,
    queryKey: challengeKeys.patterns(slug ?? "none"),
    queryFn: () => codingChallengeService.getPatterns(slug!),
    enabled: Boolean(slug),
  });
}

/** The challenges the learner has started. Signed in only. */
export function useMyChallenges(options?: { enabled?: boolean }) {
  return useQuery({
    ...READ,
    queryKey: challengeKeys.mine(),
    queryFn: () => codingChallengeService.listMine(),
    enabled: options?.enabled ?? true,
  });
}

/** For links from a course to its challenge. Signed in only. */
export function useCourseChallenge(
  courseId: string | null | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery({
    ...READ,
    queryKey: challengeKeys.course(courseId ?? "none"),
    queryFn: () => codingChallengeService.getCourseChallenge(courseId!),
    enabled: Boolean(courseId) && (options?.enabled ?? true),
  });
}

/** The header over a lab; `challenge` is null for a lab in none. */
export function useAssignmentChallenge(
  assignmentId: string | null | undefined,
  options?: { enabled?: boolean },
) {
  return useQuery({
    ...READ,
    queryKey: challengeKeys.assignment(assignmentId ?? "none"),
    queryFn: () => codingChallengeService.getAssignmentChallenge(assignmentId!),
    enabled: Boolean(assignmentId) && (options?.enabled ?? true),
  });
}

/** Staff: the course's challenge file and its state. */
export function useChallengeFile(courseId: string | null | undefined) {
  return useQuery({
    ...READ,
    queryKey: challengeKeys.file(courseId ?? "none"),
    queryFn: () => codingChallengeService.getFile(courseId!),
    enabled: Boolean(courseId),
  });
}
