import {
  getOfflineDataProvider,
  type OfflineDataProvider,
} from "@veolms/web-core";
import { hashKey } from "@tanstack/react-query";
import { authKeys } from "../services/auth/auth.keys";
import { isNetworkFailure } from "./api-error";
import { onBackOnline } from "./connection";
import { queryClient, retryQuery } from "./query-client";

export { isNetworkFailure };

/** On the `meta` of every query that may be answered from this device. */
export const OFFLINE_FALLBACK_META = { offlineFallback: true };

let answeredFromDevice = false;

/** What a query was just answered with is asked again once back online. */
export const noteAnsweredFromDevice = () => {
  answeredFromDevice = true;
};

// What the device answered counts as fresh, and a query that failed for lack
// of a network is not asked again by itself. Both are as it returns, and so is
// who is signed in: that may have ended meanwhile, here or in another tab.
onBackOnline(() => {
  const fromDevice = answeredFromDevice;
  answeredFromDevice = false;
  void queryClient.invalidateQueries(
    {
      predicate: (query) =>
        isNetworkFailure(query.state.error) ||
        hashKey(query.queryKey) === hashKey(authKeys.me()) ||
        (fromDevice && query.meta?.offlineFallback === true),
    },
    // react-query may have asked already.
    { cancelRefetch: false },
  );
});

/**
 * Runs `load`; when it fails for lack of a network, asks the registered
 * offline data provider (a plugin, e.g. offline downloads) for what it kept.
 * Without a provider, or when it has nothing, the original error stands.
 */
export async function withOfflineFallback<T>(
  load: () => Promise<T>,
  fallback: (provider: OfflineDataProvider) => Promise<unknown>,
): Promise<T> {
  try {
    return await load();
  } catch (error) {
    const provider = isNetworkFailure(error) ? getOfflineDataProvider() : null;
    if (!provider) throw error;
    const kept = await fallback(provider).catch(() => null);
    if (kept === null || kept === undefined) throw error;
    noteAnsweredFromDevice();
    return kept as T;
  }
}

/** For a query with an offline fallback: see `query-client.ts` for the rest. */
export const OFFLINE_FALLBACK_QUERY = {
  meta: OFFLINE_FALLBACK_META,
  retry: retryQuery,
};
