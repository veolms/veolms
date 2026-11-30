import type { CurrentUserResponse } from "@veolms/contracts";
import { SESSION_PRESENCE_KEY } from "../../store/sessionPresence";

/**
 * The session check, asked for by the document's head.
 *
 * Every answer about the learner waits for `/auth/me`, and it used to be
 * asked for only once the app had started: on a phone, seconds after the
 * document arrived. In a browser that was signed in last time the head asks
 * at once, and the app takes that answer when it gets there.
 *
 * Only the first check of a page takes it (`takeHeadStartedCurrentUser`),
 * and only a plain success: anything else is asked again the usual way,
 * which knows what each failure means.
 */
const HEAD_START_GLOBAL = "__veoCurrentUser";
const LEARNER_VIEW_STORAGE_KEY = "veolms-learner-view";

type HeadStart = Promise<{ data?: CurrentUserResponse } | null>;

function startFromHead(config: {
  apiBase: string;
  global: string;
  presenceKey: string;
  learnerViewKey: string;
}) {
  try {
    if (localStorage.getItem(config.presenceKey) !== "1") return;
    // The Student view asks with a header of its own: left to the app.
    if (localStorage.getItem(config.learnerViewKey) === "1") return;
    // The session is being made here.
    if (
      /^\/(auth|login|register|logout|mfa-setup)(\/|$)/.test(location.pathname)
    )
      return;
    (window as unknown as Record<string, unknown>)[config.global] = fetch(
      config.apiBase.replace(/\/+$/, "") + "/auth/me",
      { credentials: "include" },
    ).then(
      (response) => (response.ok ? response.json().catch(() => null) : null),
      () => null,
    );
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
  })});`;

/** The head's answer, once; undefined when there is none to use. */
export async function takeHeadStartedCurrentUser(): Promise<
  CurrentUserResponse | undefined
> {
  if (typeof window === "undefined") return undefined;
  const globals = window as unknown as Record<string, unknown>;
  const started = globals[HEAD_START_GLOBAL] as HeadStart | undefined;
  if (!started) return undefined;
  delete globals[HEAD_START_GLOBAL];
  const body = await started;
  return body && typeof body === "object" && "data" in body
    ? body.data
    : undefined;
}
