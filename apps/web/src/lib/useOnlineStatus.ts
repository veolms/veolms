import { useSyncExternalStore } from "react";
import {
  getConnectionState,
  isOffline,
  subscribeConnection,
  type ConnectionState,
} from "./connection";

/** See `connection.ts`. The server, and the first render after it, say online. */
export function useConnectionState(): ConnectionState {
  return useSyncExternalStore(
    subscribeConnection,
    getConnectionState,
    () => "online",
  );
}

/** False only while it is known that nothing can be reached. */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(
    subscribeConnection,
    () => !isOffline(),
    () => true,
  );
}
