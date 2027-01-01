/**
 * Username shape shared by the zod contract and dependency-light consumers.
 *
 * The web app's route matcher needs to recognise "could this path segment be
 * a public-profile username" without importing the contracts barrel, which
 * would pull zod and every schema into its startup bundle. Keep these rules
 * and `publicProfileUsernameParamsSchema` (auth/user.ts) in lockstep.
 */
export const PUBLIC_PROFILE_USERNAME_MIN_LENGTH = 3;
export const PUBLIC_PROFILE_USERNAME_MAX_LENGTH = 30;
export const PUBLIC_PROFILE_USERNAME_PATTERN = /^[a-zA-Z0-9._-]+$/;

export function isValidPublicProfileUsername(value: string): boolean {
  return (
    value.length >= PUBLIC_PROFILE_USERNAME_MIN_LENGTH &&
    value.length <= PUBLIC_PROFILE_USERNAME_MAX_LENGTH &&
    PUBLIC_PROFILE_USERNAME_PATTERN.test(value)
  );
}

export interface PossibleMention {
  /** Where the "@" is in the text. */
  index: number;
  /**
   * The usernames it may be, lower-case, the longest first. "@john.doe-please"
   * can be read as "john.doe-please", "john.doe" or "john", and only the list
   * of members says which: the first of these that is a member's is meant.
   */
  candidates: string[];
}

/**
 * The "@name"s written in a text. A username may hold dots and hyphens,
 * which also end sentences and join words, so each comes with every name it
 * can be read as. An "@" inside a word (an email address) is not one.
 *
 * Whoever is notified and whoever is linked both follow from this, so the
 * API, the web app and the emails share it. No regex lookbehind here: Safari
 * before iOS 16.4 refuses the whole script.
 */
export function findMentions(text: string): PossibleMention[] {
  const mentions: PossibleMention[] = [];
  for (const match of text.matchAll(/@([A-Za-z0-9._-]+)/g)) {
    const index = match.index;
    if (index > 0 && /[A-Za-z0-9_]/.test(text.charAt(index - 1))) continue;
    const run = match[1]!;
    const candidates: string[] = [];
    for (
      let end = Math.min(run.length, PUBLIC_PROFILE_USERNAME_MAX_LENGTH);
      end >= PUBLIC_PROFILE_USERNAME_MIN_LENGTH;
      end -= 1
    ) {
      // A name ends where the run does, or beside a dot or a hyphen.
      if (end === run.length || /[.-]/.test(run.slice(end - 1, end + 1))) {
        candidates.push(run.slice(0, end).toLowerCase());
      }
    }
    if (candidates.length > 0) mentions.push({ index, candidates });
  }
  return mentions;
}
