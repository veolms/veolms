import { QueryCache, QueryClient } from "@tanstack/react-query";

import { isClientError, isNetworkFailure } from "./api-error";
import { isOffline } from "./connection";

/**
 * One retry for failures that may pass (network, 5xx). A 4xx is the
 * server's answer and will be the same the second time; retrying it
 * doubled every request made with an expired session. Offline the answer
 * is known too: the page says so at once.
 */
export const retryQuery = (failureCount: number, error: unknown) =>
  failureCount < 1 &&
  !isClientError(error) &&
  !(isNetworkFailure(error) && isOffline());

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    // A refresh that failed only because there is no internet keeps what is
    // on screen: many pages show their error in place of the content. It is
    // asked for again once back online.
    onError: (error, query) => {
      if (
        query.state.data !== undefined &&
        isNetworkFailure(error) &&
        isOffline()
      ) {
        query.setState({ status: "success", error: null, isInvalidated: true });
      }
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      gcTime: 10 * 60 * 1000,
      retry: retryQuery,
      // Offline, react-query would hold a request back until the network
      // returns, and the page would load for ever. Sent anyway it fails at
      // once, and the page can say so.
      networkMode: "always",
      refetchOnReconnect: true,
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: 0,
    },
  },
});
