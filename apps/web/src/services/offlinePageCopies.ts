import type { QueryClient, QueryKey } from "@tanstack/react-query";
import {
  getOfflineDataProvider,
  getOfflineLibrary,
  type OfflinePageAnswer,
} from "@veolms/web-core";
import { authStore } from "../store/auth.store";
import { readSessionPresence } from "../store/sessionPresence";
import { isOfflineCopy } from "./accountSessionCopies";
import { authKeys } from "./auth/auth.keys";

/**
 * The answers Home and Courses are drawn from, kept on the device by the
 * offline provider (a plugin; without one, nothing happens) so they open as
 * last seen without the internet. Which answers: `offline` in
 * `accountSessionCopies.ts`. The provider keeps them only for an account
 * with a download here, and drops them when the session ends.
 */

const WRITE_DELAY_MS = 1500;

/** Keeps the answers as they change. Returns the unsubscriber. */
export function startOfflinePageCopies(client: QueryClient): () => void {
  const changed = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    timer = undefined;
    const hashes = [...changed];
    changed.clear();
    const provider = getOfflineDataProvider();
    const userId = authStore.getState().user?.id;
    // Presence is shared by the tabs: signed out in another one, too.
    if (!provider?.keepPageAnswers || !userId || !readSessionPresence()) return;
    const answers = hashes.flatMap((hash): OfflinePageAnswer[] => {
      const query = client.getQueryCache().get(hash);
      return query && isOfflineCopy(query.queryKey, query.state.data)
        ? [
            {
              key: JSON.stringify(query.queryKey),
              value: query.state.data,
              savedAt: query.state.dataUpdatedAt,
            },
          ]
        : [];
    });
    if (answers.length > 0) {
      void provider.keepPageAnswers(userId, answers).catch(() => undefined);
    }
  };
  // Not restarted by later changes, so a busy page still gets written.
  const soon = () => {
    timer ??= setTimeout(flush, WRITE_DELAY_MS);
  };
  const all = () => {
    for (const query of client.getQueryCache().getAll()) {
      changed.add(query.queryHash);
    }
    soon();
  };

  const unsubscribe = client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "success") return;
    const { queryKey, queryHash } = event.query;
    // The account just became known: what answered before it is kept now.
    if (queryKey[0] === authKeys.all[0] && queryKey[1] === "me") all();
    else {
      changed.add(queryHash);
      soon();
    }
  });
  // A first download makes this account one whose pages are kept, and a
  // learner may lose the connection without the answers changing again.
  const library = getOfflineLibrary();
  let lessons = library?.getSnapshot().lessons.length ?? 0;
  const unwatch = library?.supported
    ? library.subscribe(() => {
        const next = library.getSnapshot().lessons.length;
        if (next > lessons) all();
        lessons = next;
      })
    : undefined;

  return () => {
    unsubscribe();
    unwatch?.();
    clearTimeout(timer);
  };
}

/**
 * Puts the kept answers in the query cache, with when they were given, never
 * over fresher ones. For a page opened without the internet.
 */
export async function restoreOfflinePages(
  client: QueryClient,
  userId: string,
): Promise<void> {
  const answers = await getOfflineDataProvider()
    ?.readPageAnswers?.(userId)
    .catch(() => undefined);
  for (const answer of answers ?? []) {
    let queryKey: QueryKey;
    try {
      queryKey = JSON.parse(answer.key) as QueryKey;
    } catch {
      continue;
    }
    if (!Array.isArray(queryKey) || !isOfflineCopy(queryKey, answer.value)) {
      continue;
    }
    const state = client.getQueryState(queryKey);
    if (state?.data !== undefined && state.dataUpdatedAt >= answer.savedAt) {
      continue;
    }
    client.setQueryData(queryKey, answer.value, { updatedAt: answer.savedAt });
  }
}
