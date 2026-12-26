import { useState } from "react";
import type { CourseRole } from "../courses/catalogue";
import { isOfflineNow, useIsOffline } from "../lib/reachability";
import { useCurrentUser } from "../services/auth";

// Pages that show what this device kept, or say for themselves that they
// need the internet: the downloads, the chats (not the WhatsApp ones) and a
// course's page.
const OWN_HANDLING =
  /^\/(?:downloads(?:\/|$)|chat(?:\/(?!whatsapp(?:\/|$))[^/]*)?\/?$|learn\/|courses\/[^/]+\/overview\/?$)/;
// A signed-in learner's Home and Courses are kept for them.
const LEARNERS_OWN = /^\/(?:home\/?|courses(?:\/enrolled)?\/?)?$/;

/**
 * Whether the page area has nothing to show without the internet. Only for a
 * page opened without it: one already on screen is never replaced.
 */
export function useNeedsInternet(pathname: string, role: CourseRole): boolean {
  const offline = useIsOffline();
  const { data: user, isPending } = useCurrentUser();
  const [opened, setOpened] = useState(() => ({
    pathname,
    offline: isOfflineNow(),
  }));
  if (opened.pathname !== pathname) {
    setOpened({ pathname, offline: isOfflineNow() });
  } else if (opened.offline && !offline && !isOfflineNow()) {
    setOpened({ pathname, offline: false });
  }

  if (!offline || !opened.offline || OWN_HANDLING.test(pathname)) return false;
  const signedOut = !isPending && !user;
  return !(role === "student" && !signedOut && LEARNERS_OWN.test(pathname));
}
