/**
 * Themes belong to one account. The account id is part of every key so a
 * cached list or document can never be read by the next account signed in on
 * the same browser.
 */
export const themesKeys = {
  all: ["themes"] as const,
  account: (accountId: string | null) =>
    [...themesKeys.all, accountId ?? "anonymous"] as const,
  list: (accountId: string | null) =>
    [...themesKeys.account(accountId), "list"] as const,
  detail: (accountId: string | null, themeId: string) =>
    [...themesKeys.account(accountId), "detail", themeId] as const,
};
