import { getOfflineDataProvider } from "@veolms/web-core";
import { forgetChatCache } from "../lib/chatCacheDb";
import { leaveChatOutbox } from "../lib/chatOutboxDb";
import { forgetChatMediaCache } from "../lib/chatMediaCacheForget";
import { forgetChatDrafts } from "./chatDrafts.store";
import { forgetChatDraftFiles } from "./chatDraftFiles.store";
import { forgetChatDraftVoices } from "./chatDraftVoices.store";
import { forgetChatMediaEdits } from "./chatMediaEdits.store";
import { forgetSessionTabs } from "../routing/tabSessionState";

/**
 * What this browser keeps about the account that was signed in, outside the
 * account's own (id-scoped) keys, and forgets when that session ends.
 *
 * It is called from `authStore.clearAuth`, which every way out of a session
 * goes through: signing out, a request answered "not signed in", `/auth/me`
 * finding no session, deactivating the account, calling off a sign-in. Only
 * the sign-out button used to forget anything, so after a session expired
 * the next account to sign in on the same tab opened on the previous one's
 * Settings tab and saw its course search.
 *
 * Only state that is cheap to lose and wrong to hand on is listed here.
 * Unsaved writing is deliberately not: the lesson-editor drafts
 * (`veolms:lesson-editor-draft:`), the quiz-builder drafts and the
 * discussion drafts stay, because a session that expires in the middle of
 * writing must not take the text with it.
 *
 * The quiz-builder drafts are no longer handed on either: each is kept under
 * its author's account (`veolms-account-v1:<user>:veolms:quiz-builder:draft:…`,
 * see `accountScopedStorage.ts`), and a draft saved under the old
 * browser-wide key is moved to the first account that opens that builder.
 * The discussion drafts are kept the same way (see `useNewEntryDraft.ts`).
 *
 * The last-opened lesson of a course (`veolms-last-lesson-`) stays as well:
 * it is what brings the same learner back to their lesson after signing in
 * again. It is read while a lesson address is being settled, before the
 * session check has said who is signed in, so it cannot be keyed by account
 * the way the drafts are. It is handed on to nobody else instead: see
 * `claimLastOpenedLessons`.
 */

/** The course catalogue's search box (`CoursesPage`). */
export const COURSE_CATALOGUE_SEARCH_SESSION_KEY =
  "veolms-course-catalogue-search";

/**
 * Answers about the learner as last fetched in this tab, one copy per
 * account (see `services/accountSessionCopies.ts`): the enrolled courses
 * (`<prefix><user id>`), the wishlist (the same), and each course page's
 * access answer (`<prefix><user id>:<course slug>`).
 */
export const ENROLLED_COURSES_SESSION_KEY_PREFIX = "veolms-enrolled-courses:";
export const WISHLIST_SESSION_KEY_PREFIX = "veolms-wishlist:";
export const COURSE_ACCESS_SESSION_KEY_PREFIX = "veolms-course-access:";
/**
 * What a course page's "Your enrollment" last said, for the next load's
 * first paint (`<prefix><user id>:<course slug>`, see
 * `courses/overview/enrolmentWordsCopy.ts`).
 */
export const COURSE_ENROLMENT_WORDS_SESSION_KEY_PREFIX =
  "veolms-course-enrolment-words:";
export const NOTIFICATION_SUMMARY_SESSION_KEY_PREFIX =
  "veolms-notification-summary:";
/** Where each menu section was left (see `routing/sectionReturn.ts`). */
export const SECTION_RETURN_SESSION_KEY_PREFIX = "veolms-section-return:";
/** Where in a course to carry on (`<prefix><user id>:<course key>`). */
export const RESUME_CONTEXT_SESSION_KEY_PREFIX = "veolms-resume-context:";
/** Today's learning against the daily goal (the laptop on the home). */
export const LEARNING_SUMMARY_SESSION_KEY_PREFIX = "veolms-learning-summary:";
/**
 * A lesson's playback answer (its manifest and segment token), kept while
 * the token lasts (`<prefix><user id or guest>:<view>:<course>:<lesson>`,
 * see `learning/playbackBootstrapHeadStart.ts`).
 */
export const PLAYBACK_BOOTSTRAP_SESSION_KEY_PREFIX =
  "veolms-playback-bootstrap:";
/**
 * A lesson's discussion counts and the first page of its discussions as
 * last fetched in this tab (`<prefix><user id>:<course id>:<lesson id>`),
 * for the next load's first paint of the lesson page (see
 * `learning/lessonPageEarlyState.ts`). The counts are the same for every
 * reader, but a copy of one is kept under the account it was fetched for,
 * like the rest, so it goes with the session and is never shown to a
 * guest or to another account.
 */
export const LESSON_DISCUSSION_COUNTS_SESSION_KEY_PREFIX =
  "veolms-lesson-discussion-counts:";
export const LESSON_DISCUSSIONS_SESSION_KEY_PREFIX =
  "veolms-lesson-discussions:";
/**
 * The learner's home as it was last drawn in this tab, for the next load's
 * first paint (see `home/learner/learnerHomeSnapshot.ts`).
 */
export const LEARNER_HOME_SNAPSHOT_SESSION_KEY_PREFIX = "veolms-learner-home:";
/**
 * What the sidebar's profile button last showed under the name (the handle,
 * or the role with its icon), for the next load's first paint (see
 * `shell/profileHintEarlyState.ts`).
 */
export const PROFILE_CHIP_SESSION_KEY = "veolms-profile-chip";
/**
 * The editors' undo list of this tab (`<prefix><user id>`, see
 * `editing/history/TabHistoryProvider.tsx`): it holds the account's typed
 * text and its courses' pages, so it goes with the session.
 */
export const EDITOR_HISTORY_SESSION_KEY_PREFIX = "veolms:editor-history:";

/**
 * Copies of the entries above that "the app opens as it was left" kept on
 * the device between openings (local storage, `<prefix><session-storage
 * key>`). It put them back in a new tab before the session was checked, so
 * on a shared browser the next person saw the last one’s account after
 * that session had ended. Removed; copies left in a browser are deleted on
 * the next page load (`forgetDeviceCopies`) and with the session.
 */
export const DEVICE_COPY_KEY_PREFIX = "veolms-device:";

/** Deletes the device copies a browser may still hold (see above). */
export function forgetDeviceCopies(): void {
  if (typeof window === "undefined") return;
  try {
    removeMatchingKeys(window.localStorage, (key) =>
      key.startsWith(DEVICE_COPY_KEY_PREFIX),
    );
  } catch {
    // Local storage can be unavailable in privacy-restricted contexts.
  }
}

/**
 * Session-storage keys forgotten with the session, besides the remembered
 * Settings and Discussions tabs: the catalogue search, each course's
 * lesson search and whether it was open (`learning/Curriculum.tsx`,
 * `veolms-learning-<course>-curriculum-search[-open]`), and the copies of
 * the learner's answers.
 */
export function isAccountSessionStorageKey(key: string): boolean {
  return (
    key === COURSE_CATALOGUE_SEARCH_SESSION_KEY ||
    key.startsWith(ENROLLED_COURSES_SESSION_KEY_PREFIX) ||
    key.startsWith(WISHLIST_SESSION_KEY_PREFIX) ||
    key.startsWith(COURSE_ACCESS_SESSION_KEY_PREFIX) ||
    key.startsWith(COURSE_ENROLMENT_WORDS_SESSION_KEY_PREFIX) ||
    key.startsWith(NOTIFICATION_SUMMARY_SESSION_KEY_PREFIX) ||
    key.startsWith(SECTION_RETURN_SESSION_KEY_PREFIX) ||
    key.startsWith(RESUME_CONTEXT_SESSION_KEY_PREFIX) ||
    key.startsWith(LEARNING_SUMMARY_SESSION_KEY_PREFIX) ||
    key.startsWith(LESSON_DISCUSSION_COUNTS_SESSION_KEY_PREFIX) ||
    key.startsWith(LESSON_DISCUSSIONS_SESSION_KEY_PREFIX) ||
    key.startsWith(LEARNER_HOME_SNAPSHOT_SESSION_KEY_PREFIX) ||
    key.startsWith(PLAYBACK_BOOTSTRAP_SESSION_KEY_PREFIX) ||
    key === PROFILE_CHIP_SESSION_KEY ||
    key.startsWith(EDITOR_HISTORY_SESSION_KEY_PREFIX) ||
    /^veolms-learning-.+-curriculum-search(-open)?$/.test(key)
  );
}

/**
 * Local-storage keys forgotten with the session: device copies left by "the
 * app opens as it was left", and, also on the next page load
 * (`forgetLegacyLearningProgress`), the per-course progress map the player
 * used to write (`veolms-learning-<course>-progress`). Nothing writes or
 * reads it any more. It carried no account and was never lowered, and the
 * course cards showed the higher of it and the server's figure: the next
 * account was shown the previous one's progress, and a learner whose lesson
 * the server had cleared went on seeing the old percent. The cards now take
 * the server's figure, plus what the account-scoped store below holds as
 * not sent yet (`learning/catalogueCardProgress.ts`).
 *
 * The account-scoped progress store (`veolms-learning-progress-v1:<user>:…`,
 * `learning/learningProgressStorage.ts`) is not matched: it is the only key
 * of the two with a ":" in it, and it holds progress not yet sent.
 */
export function isAccountLocalStorageKey(key: string): boolean {
  return (
    isLegacyLearningProgressKey(key) || key.startsWith(DEVICE_COPY_KEY_PREFIX)
  );
}

function isLegacyLearningProgressKey(key: string): boolean {
  return (
    key.startsWith("veolms-learning-") &&
    key.endsWith("-progress") &&
    !key.includes(":")
  );
}

function removeMatchingKeys(
  storage: Storage,
  shouldRemove: (key: string) => boolean,
) {
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key !== null && shouldRemove(key)) keys.push(key);
  }
  for (const key of keys) storage.removeItem(key);
}

const LAST_OPENED_LESSON_KEY_PREFIX = "veolms-last-lesson-";
/** Whose the remembered lessons are. Not under the prefix above. */
const LAST_OPENED_LESSON_OWNER_KEY = "veolms-resume-owner";

/**
 * Called when an account is known to be signed in. The remembered
 * last-opened lessons belong to the account that was signed in when they
 * were written. The same account signing in again keeps them. A different
 * account does not inherit them: they are removed, and from then on the
 * entries are that account's. Lessons opened while signed out, with no owner
 * recorded, go to the first account that signs in, which is the person who
 * was just browsing.
 */
export function claimLastOpenedLessons(
  accountId: string,
  storage: Pick<
    Storage,
    "getItem" | "setItem" | "removeItem" | "key" | "length"
  > | null = typeof window === "undefined" ? null : window.localStorage,
): void {
  if (!storage) return;
  try {
    const owner = storage.getItem(LAST_OPENED_LESSON_OWNER_KEY);
    if (owner === accountId) return;
    if (owner !== null) {
      removeMatchingKeys(storage as Storage, (key) =>
        key.startsWith(LAST_OPENED_LESSON_KEY_PREFIX),
      );
    }
    storage.setItem(LAST_OPENED_LESSON_OWNER_KEY, accountId);
  } catch {
    // Local storage can be unavailable in privacy-restricted contexts.
  }
}

/**
 * What a plugin keeps to open pages without the internet (see
 * services/offlinePageCopies.ts): the answers and who was signed in.
 */
export function forgetOfflinePages(): void {
  void getOfflineDataProvider()
    ?.forgetPageAnswers?.()
    .catch(() => undefined);
}

export function forgetAccountBrowserState(): void {
  if (typeof window === "undefined") return;
  forgetOfflinePages();
  forgetSessionTabs();
  // The chats kept for instant opening (lib/chatCacheDb.ts), and their
  // photos and videos kept on this device (lib/chatMediaCache.ts).
  forgetChatCache();
  forgetChatMediaCache();
  forgetChatDrafts();
  forgetChatDraftVoices();
  forgetChatDraftFiles();
  forgetChatMediaEdits();
  // What was done here and is not sent is only deleted once signed out
  // (lib/waitingActionsDb.ts); this tab lets go of its chat messages.
  leaveChatOutbox();
  try {
    removeMatchingKeys(window.sessionStorage, isAccountSessionStorageKey);
  } catch {
    // Session storage can be unavailable in privacy-restricted contexts.
  }
  try {
    removeMatchingKeys(window.localStorage, isAccountLocalStorageKey);
  } catch {
    // Local storage can be unavailable in privacy-restricted contexts.
  }
}

/**
 * Removes the progress maps the player used to leave under
 * `veolms-learning-<course>-progress` (see `isLegacyLearningProgressKey`).
 * Nothing reads them any more; this clears what earlier visits left behind,
 * whoever is signed in.
 */
export function forgetLegacyLearningProgress(
  storage: Pick<
    Storage,
    "removeItem" | "key" | "length"
  > | null = typeof window === "undefined" ? null : window.localStorage,
): void {
  if (!storage) return;
  try {
    removeMatchingKeys(storage as Storage, isLegacyLearningProgressKey);
  } catch {
    // Local storage can be unavailable in privacy-restricted contexts.
  }
}
