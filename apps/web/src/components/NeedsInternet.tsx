import { useEffect, useState } from "react";
import { testConnection } from "../lib/connection";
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
        // Back online, what failed is asked again (lib/offline-data.ts).
        void testConnection();
      }}
    />
  );
}
