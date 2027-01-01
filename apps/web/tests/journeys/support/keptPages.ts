import type { BrowserContext, Page } from "@playwright/test";

import { API } from "./chatFiles";
import { PORTS } from "./ports";

/** Everything the open app asks for over the internet. */
export const INTERNET = new RegExp(
  `^http://127\\.0\\.0\\.1:${PORTS.api}/|/robots\\.txt\\?connection`,
);

const USER = "stand-in:user";
const PAGES = "stand-in:pages";

/**
 * Stands in for the offline plugin: it keeps the page answers the app hands
 * it, by account, and who was signed in. The real one is not in this
 * repository; the app only knows its methods (`OfflineDataProvider`).
 */
export async function keepPagesOnDevice(context: BrowserContext) {
  await context.addInitScript(
    ({ userKey, pagesKey }) => {
      type Answer = { key: string; value: unknown; savedAt: number };
      const read = () =>
        JSON.parse(localStorage.getItem(pagesKey) ?? "{}") as Record<
          string,
          Record<string, Answer>
        >;
      const nothing = () => Promise.resolve(null);
      Object.assign(globalThis, {
        // As web-core makes it when it is first asked for.
        [Symbol.for("veolms.web-core.contributions")]: {
          snapshot: {
            lessonCardActions: [],
            profileMenuLinks: [],
            analyticsTabs: [],
            courseEditorSections: [],
            settingsRows: [],
            platformTabs: [],
          },
          listeners: new Set(),
          offlineData: {
            currentUser: () =>
              Promise.resolve(
                JSON.parse(localStorage.getItem(userKey) ?? "null") as unknown,
              ),
            courseOverview: nothing,
            playbackBootstrap: nothing,
            keepPageAnswers: (userId: string, answers: Answer[]) => {
              const all = read();
              const mine = (all[userId] ??= {});
              for (const answer of answers) {
                // The real one does not write what it has.
                if (mine[answer.key]?.savedAt === answer.savedAt) continue;
                mine[answer.key] = answer;
              }
              localStorage.setItem(pagesKey, JSON.stringify(all));
              return Promise.resolve();
            },
            readPageAnswers: (userId: string) =>
              Promise.resolve(Object.values(read()[userId] ?? {})),
            forgetPageAnswers: () => {
              localStorage.removeItem(pagesKey);
              localStorage.removeItem(userKey);
              return Promise.resolve();
            },
          },
        },
      });
    },
    { userKey: USER, pagesKey: PAGES },
  );
}

/** The plugin also keeps who is signed in. */
export async function keepUserOnDevice(page: Page) {
  const answer = await page.request.get(`${API}/auth/me`);
  const { data } = (await answer.json()) as { data: unknown };
  await page.evaluate(
    ([key, user]) => localStorage.setItem(key!, user!),
    [USER, JSON.stringify(data)],
  );
}

/** The kept answers that hold something, by their key. */
export async function keptAnswers(page: Page): Promise<Record<string, string>> {
  const kept = await page.evaluate(
    (key) => localStorage.getItem(key) ?? "{}",
    PAGES,
  );
  const accounts = JSON.parse(kept) as Record<
    string,
    Record<string, { value: unknown }>
  >;
  return Object.fromEntries(
    Object.values(accounts)
      .flatMap((answers) => Object.entries(answers))
      .filter(([, answer]) => answer.value !== null)
      .map(([key, answer]) => [key, JSON.stringify(answer.value)]),
  );
}
