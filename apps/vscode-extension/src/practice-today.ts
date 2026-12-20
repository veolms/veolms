import {
  learningSummaryResponseSchema,
  type LearningSummaryResponse,
} from "@veolms/contracts";

import { ApiError, type createApi } from "./api.ts";

type Api = ReturnType<typeof createApi>;

/** The status bar words: the website's streak and today's minutes toward its goal. */
export function todayText(
  s: LearningSummaryResponse | undefined,
): string | undefined {
  if (!s) return undefined;
  const days = s.currentStreakDays;
  const flame =
    days > 0 ? `$(flame) ${days} ${days === 1 ? "day" : "days"} · ` : "";
  return s.goalCompletedToday
    ? `${flame}goal met today`
    : `${flame}${Math.floor(s.todaySeconds / 60)} of ${s.todayGoalMinutes} min today`;
}

export const todayTooltip = (displayName: string) =>
  `Your daily goal and streak, the same as on ${displayName}. Click to change your goal on the website.`;

export function createToday(deps: {
  api: Pick<Api, "get" | "account">;
  show(text: string | undefined): void;
}) {
  return {
    async refresh(site: string): Promise<void> {
      const who = await deps.api.account(site);
      if (!who) return deps.show(undefined);
      try {
        const summary = await deps.api.get(
          site,
          "/learning/summary",
          learningSummaryResponseSchema,
          who,
        );
        // A reply for an account that has since gone is never shown.
        if ((await deps.api.account(site)) === who)
          deps.show(todayText(summary));
      } catch (error) {
        // Offline keeps what is there; a signed-out or older server hides it.
        if (
          error instanceof ApiError &&
          (error.status === 401 || error.status === 404)
        )
          deps.show(undefined);
      }
    },
    clear: () => deps.show(undefined),
  };
}
