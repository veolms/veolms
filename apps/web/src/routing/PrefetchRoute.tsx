import { useEffect, useState } from "react";
import { PrefetchPageLinks } from "react-router";

import type { RouteManifest } from "./routeStylesheetPrimer";

/**
 * `<PrefetchPageLinks>` that never reloads the open page. React Router
 * reloads the whole page when a route file it loads is gone, even for a
 * prefetch, and after a release an open tab's files are gone. So the file is
 * loaded here first, and a missing one is simply not prefetched.
 */
export function PrefetchRoute({
  page,
  routeId,
}: {
  page: string;
  routeId: string;
}) {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const file = (window as { __reactRouterManifest?: RouteManifest })
      .__reactRouterManifest?.routes?.[routeId]?.module;
    if (!file) return;
    let mounted = true;
    void import(/* @vite-ignore */ file).then(
      () => mounted && setLoaded(true),
      () => undefined,
    );
    return () => {
      mounted = false;
    };
  }, [routeId]);
  return loaded ? <PrefetchPageLinks page={page} /> : null;
}
