import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import type { ComponentProps } from "react";

import { useOnlineStatus } from "../lib/useOnlineStatus";
import { useIsWaiting } from "../services/waitingActions";
import { TimeAgo } from "./TimeAgo";

/**
 * When a post was written, or that it still waits to be sent: it is never
 * shown as posted before the server has it.
 */
export function WaitingTime({
  clientId,
  ...time
}: { clientId?: string } & ComponentProps<typeof TimeAgo>) {
  const isWaiting = useIsWaiting(clientId);
  const isOnline = useOnlineStatus();
  if (!isWaiting) return <TimeAgo {...time} />;
  return (
    <span className={`inline-flex items-center gap-1 ${time.className ?? ""}`}>
      <Clock size={13} weight="bold" aria-hidden="true" />
      {isOnline ? "Not sent yet, still trying" : "Waiting for internet"}
    </span>
  );
}
