import { useState } from "react";
import type { CourseRole } from "../courses/catalogue";
import { isOffline } from "../lib/connection";
import { useOnlineStatus } from "../lib/useOnlineStatus";
import { useCurrentUser } from "../services/auth";

// Pages that show what this device kept, or say for themselves that they
// need the internet: the downloads, the chats (not the WhatsApp ones) and a
// course's page.
const OWN_HANDLING =
  /^\/(?:downloads(?:\/|$)|chat(?:\/(?!whatsapp(?:\/|$))[^/]*)?\/?$|learn\/|courses\/[^/]+\/overview\/?$)/;
// A signed-in learner's own pages are kept as they last saw them
// (services/offlinePageCopies.ts), and say so themselves when they are not.
const LEARNERS_OWN =
  /^\/(?:(?:home|courses(?:\/enrolled)?|progress|notifications|(?:discussions|practice|settings)(?:\/.*)?|quizzes(?:\/attempt\/[^/]+)?)\/?)?$/;

/** Whether what a learner sees at this address is kept on their device. */
export const isKeptPage = (pathname: string, role: CourseRole) =>
  role === "student" &&
  (LEARNERS_OWN.test(pathname) || /^\/courses\/[^/]+\/overview/.test(pathname));

/**
 * Whether the page area has nothing to show without the internet. Only for a
 * page opened without it: one already on screen is never replaced.
 */
export function useNeedsInternet(pathname: string, role: CourseRole): boolean {
  const offline = !useOnlineStatus();
  const { data: user, isPending } = useCurrentUser();
  const [opened, setOpened] = useState(() => ({
    pathname,
    offline: isOffline(),
  }));
  if (opened.pathname !== pathname) {
    setOpened({ pathname, offline: isOffline() });
  } else if (opened.offline && !offline && !isOffline()) {
    setOpened({ pathname, offline: false });
  }

  if (!offline || !opened.offline || OWN_HANDLING.test(pathname)) return false;
  const signedOut = !isPending && !user;
  return !(role === "student" && !signedOut && LEARNERS_OWN.test(pathname));
}
