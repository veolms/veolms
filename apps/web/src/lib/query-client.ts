import { QueryClient } from "@tanstack/react-query";

import { isClientError } from "./api-error";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      gcTime: 10 * 60 * 1000,
      // One retry for failures that may pass (network, 5xx). A 4xx is the
      // server's answer and will be the same the second time; retrying it
      // doubled every request made with an expired session.
      retry: (failureCount, error) => failureCount < 1 && !isClientError(error),
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: 0,
    },
  },
});
