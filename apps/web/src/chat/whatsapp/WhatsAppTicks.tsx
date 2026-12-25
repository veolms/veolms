import type { WhatsAppChatMessageStatus } from "@veolms/contracts";

import { FailedMark } from "../BubbleMeta";
import { StatusTicks } from "../ChatTicks";

/** A message of ours: a clock, ticks, or that it did not go. */
export function WhatsAppTicks({
  status,
}: {
  status: WhatsAppChatMessageStatus;
}) {
  if (status === "failed") return <FailedMark />;
  return (
    <StatusTicks
      seq={status === "pending" ? 0 : 1}
      deliveredSeq={status === "delivered" || status === "read" ? 1 : null}
      readSeq={status === "read" ? 1 : null}
    />
  );
}
