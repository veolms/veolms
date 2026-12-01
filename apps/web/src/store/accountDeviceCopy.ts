import {
  COURSE_ACCESS_SESSION_KEY_PREFIX,
  COURSE_ENROLMENT_WORDS_SESSION_KEY_PREFIX,
  DASHBOARD_SNAPSHOT_SESSION_KEY_PREFIX,
  DASHBOARD_SUMMARY_SESSION_KEY_PREFIX,
  DEVICE_COPY_KEY_PREFIX,
  ENROLLED_COURSES_SESSION_KEY_PREFIX,
  LEARNER_HOME_SNAPSHOT_SESSION_KEY_PREFIX,
  LEARNING_SUMMARY_SESSION_KEY_PREFIX,
  NOTIFICATION_SUMMARY_SESSION_KEY_PREFIX,
  PROFILE_CHIP_SESSION_KEY,
  RESUME_CONTEXT_SESSION_KEY_PREFIX,
  WISHLIST_SESSION_KEY_PREFIX,
} from "./accountBrowserState";
import {
  AUTH_IDENTITY_HINT_KEY,
  SESSION_PRESENCE_KEY,
} from "./sessionPresence";

/**
 * The app opens as it was left.
 *
 * What a tab knows about the signed-in learner (who they are, their courses,
 * where to carry on, their home or dashboard as last drawn) is kept in its session
 * storage, and a reload is drawn from it at once. Session storage ends with
 * the tab: an installed app that was closed, a new tab, or a tab the phone
 * put away started from placeholders and waited for every answer again.
 *
 * So the same few entries are also kept in local storage whenever the tab is
 * left or hidden, and a script in the document's head puts them back when a
 * tab starts with none. From there everything is as on a reload: the copies
 * are shown, checked against the API and replaced (see
 * `services/accountSessionCopies.ts`, which also drops them when the session
 * check answers with another account).
 *
 * - Kept only while this browser is signed in, for the account the session
 *   check confirmed, and deleted with the session in every way it can end
 *   (`forgetAccountBrowserState`).
 * - Nothing that unlocks anything is kept (no playback tokens), and no
 *   course's price: an access answer only for a course the learner has.
 * - The drawn home is put back only by the build that drew it; its markup
 *   names that build's files.
 * - Each entry carries when it was fetched, and is too old after the same
 *   time as in the tab.
 */

const BUILD_KEY = `${DEVICE_COPY_KEY_PREFIX}build`;

/** Entries kept for an account: `<prefix><user id>...`. */
const KEPT_PREFIXES = [
  ENROLLED_COURSES_SESSION_KEY_PREFIX,
  WISHLIST_SESSION_KEY_PREFIX,
  COURSE_ACCESS_SESSION_KEY_PREFIX,
  COURSE_ENROLMENT_WORDS_SESSION_KEY_PREFIX,
  RESUME_CONTEXT_SESSION_KEY_PREFIX,
  LEARNING_SUMMARY_SESSION_KEY_PREFIX,
  NOTIFICATION_SUMMARY_SESSION_KEY_PREFIX,
  LEARNER_HOME_SNAPSHOT_SESSION_KEY_PREFIX,
  DASHBOARD_SNAPSHOT_SESSION_KEY_PREFIX,
  DASHBOARD_SUMMARY_SESSION_KEY_PREFIX,
];

/** In all. The rest of local storage is the app's own small settings. */
const MAX_TOTAL_LENGTH = 1_500_000;

const isKept = (key: string, value: string, userId: string) => {
  if (key === AUTH_IDENTITY_HINT_KEY || key === PROFILE_CHIP_SESSION_KEY) {
    return value.includes(userId);
  }
  if (!KEPT_PREFIXES.some((prefix) => key.startsWith(`${prefix}${userId}`))) {
    return false;
  }
  return (
    !key.startsWith(COURSE_ACCESS_SESSION_KEY_PREFIX) ||
    value.includes('"enrolled":true')
  );
};

function saveAccountDeviceCopy(userId: string, build: string) {
  try {
    // Signed out in another tab meanwhile: that tab has cleaned up.
    if (localStorage.getItem(SESSION_PRESENCE_KEY) !== "1") return;
    const entries: [string, string][] = [];
    for (let index = 0; index < sessionStorage.length; index += 1) {
      const key = sessionStorage.key(index);
      const value = key === null ? null : sessionStorage.getItem(key);
      if (key && value && isKept(key, value, userId)) {
        entries.push([key, value]);
      }
    }
    // Without the identity nothing else is read.
    if (!entries.some(([key]) => key === AUTH_IDENTITY_HINT_KEY)) return;
    // The smallest first: what is left out is the drawn home.
    entries.sort(([, a], [, b]) => a.length - b.length);

    const kept = new Set<string>([BUILD_KEY]);
    let total = 0;
    for (const [key, value] of entries) {
      total += value.length;
      if (total > MAX_TOTAL_LENGTH) break;
      kept.add(DEVICE_COPY_KEY_PREFIX + key);
    }
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(DEVICE_COPY_KEY_PREFIX) && !kept.has(key)) {
        localStorage.removeItem(key);
      }
    }
    const put = (key: string, value: string) => {
      if (localStorage.getItem(key) !== value) localStorage.setItem(key, value);
    };
    put(BUILD_KEY, build);
    for (const [key, value] of entries) {
      if (kept.has(DEVICE_COPY_KEY_PREFIX + key)) {
        put(DEVICE_COPY_KEY_PREFIX + key, value);
      }
    }
  } catch {
    // Full or unavailable: the next opening waits for its answers, as before.
  }
}

/**
 * Keeps the copy in step whenever this page is left or hidden.
 * `confirmedUserId` is the account the session check confirmed, if any.
 * Returns the unsubscriber.
 */
export function startAccountDeviceCopy(
  build: string,
  confirmedUserId: () => string | null,
): () => void {
  const save = () => {
    const userId = confirmedUserId();
    if (userId) saveAccountDeviceCopy(userId, build);
  };
  const saveWhenHidden = () => {
    if (document.visibilityState === "hidden") save();
  };
  // On the window, which hears of it after the document: the home's own
  // copy of itself is made on the document's event.
  window.addEventListener("pagehide", save);
  window.addEventListener("visibilitychange", saveWhenHidden);
  return () => {
    window.removeEventListener("pagehide", save);
    window.removeEventListener("visibilitychange", saveWhenHidden);
  };
}

function restoreFromHead(config: {
  presenceKey: string;
  identityKey: string;
  prefix: string;
  buildKey: string;
  snapshotPrefix: string;
  build: string;
}) {
  try {
    if (localStorage.getItem(config.presenceKey) !== "1") return;
    // This tab has its own, or is being used by an account already.
    if (sessionStorage.getItem(config.identityKey)) return;
    if (!localStorage.getItem(config.prefix + config.identityKey)) return;
    const sameBuild = localStorage.getItem(config.buildKey) === config.build;
    for (let index = 0; index < localStorage.length; index += 1) {
      const name = localStorage.key(index);
      if (!name || name.indexOf(config.prefix) !== 0) continue;
      if (name === config.buildKey) continue;
      const key = name.slice(config.prefix.length);
      if (key.indexOf(config.snapshotPrefix) === 0 && !sameBuild) continue;
      const value = localStorage.getItem(name);
      if (value) sessionStorage.setItem(key, value);
    }
  } catch {
    // Nothing is put back: the page waits for its answers, as before.
  }
}

/**
 * Runs from the document's head (see root.tsx), before every script there
 * that reads the tab's copies.
 */
export const getAccountDeviceCopyBootstrapScript = (build: string) =>
  `(${restoreFromHead.toString()})(${JSON.stringify({
    presenceKey: SESSION_PRESENCE_KEY,
    identityKey: AUTH_IDENTITY_HINT_KEY,
    prefix: DEVICE_COPY_KEY_PREFIX,
    buildKey: BUILD_KEY,
    snapshotPrefix: LEARNER_HOME_SNAPSHOT_SESSION_KEY_PREFIX,
    build,
  })});`;
