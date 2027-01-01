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

/** Calls this close together become one request. */
const JOIN_MS = 500;
/** Numbers younger than this are not asked for again only because the window came back. */
const FRESH_MS = 60_000;

/** True only when a window that was away has the learner again, not on every change of its state. */
export function cameBack(focused: boolean) {
  return (now: boolean): boolean => {
    const back = now && !focused;
    focused = now;
    return back;
  };
}

/** The learner's calendar day, as one word. */
const dayOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export function createToday(deps: {
  api: Pick<Api, "get" | "account">;
  show(words: ReturnType<typeof todayWords> | undefined, site?: string): void;
  /** For tests. */
  now?: () => Date;
}) {
  const now = deps.now ?? (() => new Date());
  const today = () => dayOf(now());
  let latest = 0;
  // Whose numbers are on screen: an error never keeps another account's.
  let onScreen:
    { who: string; site: string; day: string; at: number } | undefined;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  // The site a request is out for.
  let asking: string | undefined;
  /** This site's numbers, read today, are up. */
  const current = (site: string) =>
    onScreen?.site === site && onScreen.day === today();
  const hide = () => {
    onScreen = undefined;
    deps.show(undefined);
  };
  async function refresh(site: string): Promise<void> {
    const call = ++latest;
    asking = site;
    const who = await deps.api.account(site);
    if (call !== latest) return;
    if (!who) {
      asking = undefined;
      return hide();
    }
    try {
      const summary = await deps.api.get(
        site,
        "/learning/summary",
        learningSummaryResponseSchema,
        who,
      );
      // A reply for an account that has since gone, or a newer call's, is never shown.
      if (call !== latest || (await deps.api.account(site)) !== who) return;
      onScreen = { who, site, day: today(), at: now().getTime() };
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
    } finally {
      if (call === latest) asking = undefined;
    }
  }
  return {
    refresh,
    /** Asks soon: at once when nothing of this site is up or on its way (start, sign-in, another account or day). */
    ask(site: string): void {
      clearTimeout(waiting);
      const wait = current(site) || asking === site ? JOIN_MS : 0;
      waiting = setTimeout(() => void refresh(site), wait);
    },
    /** Worth asking again when the learner comes back to the window. */
    stale: (site: string): boolean =>
      !current(site) || now().getTime() - onScreen!.at > FRESH_MS,
    clear() {
      latest++;
      clearTimeout(waiting);
      asking = undefined;
      hide();
    },
  };
}
