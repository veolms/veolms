import { useSyncExternalStore } from "react";

import type { LiveRoomController } from "./liveRoomController";

/** Re-renders whenever anything in the class changes. */
export function useLiveRoom(controller: LiveRoomController): number {
  return useSyncExternalStore(
    controller.subscribe,
    controller.getVersion,
    controller.getVersion,
  );
}
