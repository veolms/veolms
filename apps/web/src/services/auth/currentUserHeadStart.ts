import type {
  CurrentUserResponse,
  LearnerHomeResponse,
} from "@veolms/contracts";
import { authStore } from "../../store/auth.store";
import {
  ENROLLED_COURSES_SESSION_KEY_PREFIX,
  LEARNING_SUMMARY_SESSION_KEY_PREFIX,
} from "../../store/accountBrowserState";
import {
  AUTH_IDENTITY_HINT_KEY,
  SESSION_PRESENCE_KEY,
} from "../../store/sessionPresence";

/**
 * The session check, asked for by the document's head.
 *
 * Every answer about the learner waits for `/auth/me`, and it used to be
 * asked for only once the app had started: on a phone, seconds after the
 * document arrived. In a browser that was signed in last time the head asks
 * at once, and the app takes that answer when it gets there.
 *
 * Only the first check of a page takes it (`takeHeadStarted`), and only a
 * plain success: anything else is asked again the usual way, which knows
 * what each failure means.
 *
 * A browser whose account opened on the dashboard last time also asks for
 * what the dashboard waits for, which were asked for one after another once
 * the app ran: what the account may do, and the dashboard's numbers. Each is
 * answered for the session itself, so an account that may no longer see
 * them is refused as it would be later. Any other account opening the home
 * asks for a learner's (their courses, goal and place), unless this tab has
 * one from a moment ago, which the app would use as it is.
 */
const HEAD_START_GLOBAL = "__veoHeadStart";
const LEARNER_VIEW_STORAGE_KEY = "veolms-learner-view";
/** As `home/learner/pinnedHomeCourse.ts` writes it, one per account. */
const PINNED_HOME_COURSE_KEY = "veolms-home-course";

/** An answer older than this is asked for again. */
const USABLE_MS = 30_000;

type HeadStart = Promise<{ data?: unknown } | null>;

interface HeadStartedAnswers {
  currentUser: CurrentUserResponse;
  capabilities: unknown;
  dashboard: unknown;
  learnerHome: LearnerHomeResponse;
}

/** The answer's own query takes it as fresh this long (`prefetchLearnerHome`). */
const LEARNER_HOME_FRESH_MS = 60_000;

function startFromHead(config: {
  apiBase: string;
  global: string;
  presenceKey: string;
  learnerViewKey: string;
  identityKey: string;
  pinnedCourseKey: string;
  learnerCopies: string[];
  learnerFreshMs: number;
}) {
  try {
    if (localStorage.getItem(config.presenceKey) !== "1") return;
    // The Student view asks with a header of its own: left to the app.
    if (localStorage.getItem(config.learnerViewKey) === "1") return;
    // The session is being made here.
    if (
      /^\/(auth|login|register|logout|mfa-setup|setup)(\/|$)/.test(
        location.pathname,
      )
    )
      return;
    const ask = (path: string) =>
      fetch(config.apiBase.replace(/\/+$/, "") + path, {
        credentials: "include",
      }).then(
        (response) => (response.ok ? response.json().catch(() => null) : null),
        () => null,
      );
    const session = ask("/auth/me");
    const started: Record<string, Promise<unknown>> = {
      currentUser: session,
      session,
    };
    const home = document.documentElement.getAttribute("data-home-hint");
    const staff = home === "dashboard" || home === "admin-dashboard";
    // What the account may do: every staff page waits for it, after the
    // session check, before it shows anything (Orders at phone speed: asked
    // at 2.3 s, once the app had started, 8 Dec 2026).
    if (staff) started.capabilities = ask("/me/capabilities");
    if (staff && /^\/((home|dashboard)\/?)?$/.test(location.pathname)) {
      started.dashboard = ask(
        "/analytics/dashboard?range=30d&timeZone=" +
          encodeURIComponent(
            Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
          ),
      );
    } else if (/^\/(home\/?)?$/.test(location.pathname)) {
      try {
        const { userId } = JSON.parse(
          sessionStorage.getItem(config.identityKey) || "{}",
        ) as { userId?: string };
        const isFresh = (prefix: string) => {
          const copy = JSON.parse(
            sessionStorage.getItem(prefix + userId) || "null",
          ) as { savedAt?: number } | null;
          const age = Date.now() - (copy?.savedAt ?? 0);
          return age >= 0 && age < config.learnerFreshMs;
        };
        if (userId && !config.learnerCopies.every(isFresh)) {
          const pinned = localStorage.getItem(
            config.pinnedCourseKey + "-" + userId,
          );
          started.learnerHome = ask(
            "/home/learner" +
              (pinned ? "?pinnedCourseId=" + encodeURIComponent(pinned) : ""),
          );
          (started as Record<string, unknown>).learnerHomePinned = pinned;
        }
      } catch {
        // The app asks, as before.
      }
    }
    (window as unknown as Record<string, unknown>)[config.global] = started;
  } catch {
    // The app asks, as before.
  }
}

/** Runs from the document's head (see root.tsx). */
export const getCurrentUserHeadStartScript = (apiBase: string) =>
  `(${startFromHead.toString()})(${JSON.stringify({
    apiBase,
    global: HEAD_START_GLOBAL,
    presenceKey: SESSION_PRESENCE_KEY,
    learnerViewKey: LEARNER_VIEW_STORAGE_KEY,
    identityKey: AUTH_IDENTITY_HINT_KEY,
    pinnedCourseKey: PINNED_HOME_COURSE_KEY,
    learnerCopies: [
      ENROLLED_COURSES_SESSION_KEY_PREFIX,
      LEARNING_SUMMARY_SESSION_KEY_PREFIX,
    ],
    learnerFreshMs: LEARNER_HOME_FRESH_MS,
  })});`;

/**
 * The head's answer, once; undefined when there is none to use. Any sign-in
 * or sign-out since the page opened makes the session's answer old, and
 * another account makes the rest old.
 */
export async function takeHeadStarted<Name extends keyof HeadStartedAnswers>(
  name: Name,
): Promise<HeadStartedAnswers[Name] | undefined> {
  if (typeof window === "undefined") return undefined;
  const globals = window as unknown as Record<
    string,
    Partial<Record<keyof HeadStartedAnswers | "session", HeadStart>> | undefined
  >;
  const all = globals[HEAD_START_GLOBAL];
  const started = all?.[name];
  if (!all || !started) return undefined;
  delete all[name];
  if (name === "currentUser") {
    if (authStore.getWriteGeneration() !== 0) return undefined;
  } else {
    if (performance.now() > USABLE_MS) return undefined;
    // Answered for the account the page opened with, and only for it.
    const owner = ((await all.session)?.data as CurrentUserResponse)?.id;
    const current = authStore.getState().user?.id;
    if (!owner || (current && current !== owner)) return undefined;
  }
  const body = await started;
  return body && typeof body === "object" && "data" in body
    ? (body.data as HeadStartedAnswers[Name])
    : undefined;
}

/** The head's learner home, if it asked with the same pinned course. */
export async function takeHeadStartedLearnerHome(
  pinnedCourseId: string | null,
): Promise<LearnerHomeResponse | undefined> {
  if (typeof window === "undefined") return undefined;
  const all = (window as unknown as Record<string, unknown>)[
    HEAD_START_GLOBAL
  ] as { learnerHomePinned?: string | null } | undefined;
  if (!all || (all.learnerHomePinned ?? null) !== pinnedCourseId) {
    return undefined;
  }
  return takeHeadStarted("learnerHome");
}
