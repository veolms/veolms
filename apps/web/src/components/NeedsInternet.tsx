import { useEffect, useState } from "react";
import { queryClient } from "../lib/query-client";
import { isNetworkFailure } from "../lib/offline-data";
import { noteServerAnswered } from "../lib/reachability";
import { LoadError } from "./LoadError";

/** In a page's place, without the internet, when nothing of it is kept. */
export function NeedsInternet() {
  const [trying, setTrying] = useState(false);
  useEffect(() => {
    if (!trying) return undefined;
    const timer = window.setTimeout(() => setTrying(false), 1200);
    return () => window.clearTimeout(timer);
  }, [trying]);

  return (
    <LoadError
      title="This needs the internet"
      subject="this page"
      message="Connect to the internet and try again."
      testId="needs-internet"
      retrying={trying}
      onRetry={() => {
        setTrying(true);
        if (!navigator.onLine) return;
        // Asked again: a server that answers ends the offline state.
        noteServerAnswered();
        void queryClient.invalidateQueries({
          predicate: (query) => isNetworkFailure(query.state.error),
        });
      }}
    />
  );
}
