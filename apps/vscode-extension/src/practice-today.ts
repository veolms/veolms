import {
  learningSummaryResponseSchema,
  type LearningSummaryResponse,
} from "@veolms/contracts";

import { ApiError, type createApi } from "./api.ts";

type Api = ReturnType<typeof createApi>;

/** The status bar words: today's minutes toward the website's goal, and for the hover the streak too. */
export function todayWords(s: LearningSummaryResponse): {
  short: string;
  long: string;
} {
  const minutes = `${Math.floor(s.todaySeconds / 60)} of ${s.todayGoalMinutes}`;
  const days = s.currentStreakDays;
  const streak =
    days > 0 ? ` ${days} ${days === 1 ? "day" : "days"} in a row.` : "";
  return s.goalCompletedToday
    ? { short: "Goal met", long: `Goal met today.${streak}` }
    : { short: `${minutes} min`, long: `${minutes} minutes today.${streak}` };
}

/** The learner's calendar day, as one word. */
const dayOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export function createToday(deps: {
  api: Pick<Api, "get" | "account">;
  show(words: ReturnType<typeof todayWords> | undefined, site?: string): void;
  /** For tests. */
  now?: () => Date;
}) {
  const today = () => dayOf((deps.now ?? (() => new Date()))());
  let latest = 0;
  // Whose numbers are on screen: an error never keeps another account's.
  let onScreen: { who: string; site: string; day: string } | undefined;
  const hide = () => {
    onScreen = undefined;
    deps.show(undefined);
  };
  return {
    async refresh(site: string): Promise<void> {
      const call = ++latest;
      const who = await deps.api.account(site);
      if (call !== latest) return;
      if (!who) return hide();
      try {
        const summary = await deps.api.get(
          site,
          "/learning/summary",
          learningSummaryResponseSchema,
          who,
        );
        // A reply for an account that has since gone, or a newer call's, is never shown.
        if (call !== latest || (await deps.api.account(site)) !== who) return;
        onScreen = { who, site, day: today() };
        deps.show(todayWords(summary), site);
      } catch (error) {
        if (call !== latest) return;
        const gone =
          error instanceof ApiError &&
          (error.status === 401 || error.status === 404);
        // Offline keeps the text only when it is this account's and was read today: "goal met" is not yesterday's.
        if (
          gone ||
          (onScreen &&
            (onScreen.who !== who ||
              onScreen.site !== site ||
              onScreen.day !== today()))
        )
          hide();
      }
    },
    clear() {
      latest++;
      hide();
    },
  };
}
