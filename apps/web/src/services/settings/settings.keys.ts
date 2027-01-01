/**
 * settings.json belongs to one account. The account id is part of the key so
 * a cached document can never be read by the next account signed in on the
 * same browser.
 */
export const settingsKeys = {
  all: ["settings"] as const,
  account: (accountId: string | null) =>
    [...settingsKeys.all, accountId ?? "anonymous"] as const,
  revisions: (accountId: string | null) =>
    [...settingsKeys.account(accountId), "revisions"] as const,
  revision: (accountId: string | null, revisionId: string) =>
    [...settingsKeys.revisions(accountId), revisionId] as const,
};
