import type { WhatsAppMarketingStatusResponse } from "@veolms/contracts";

import { cn } from "../../../lib/utils";
import { formatCount } from "../whatsappHelpers";
import { dividerClass } from "../../marketingUi";

const QUALITY = {
  green: ["bg-emerald-500", "High quality"],
  yellow: ["bg-amber-500", "Medium quality"],
  red: ["bg-rose-500", "Low quality"],
  unknown: ["bg-(--muted)", "Quality not known yet"],
} as const;

/** The number in use, its quality and what may still go out today. */
export function AccountLine({
  status,
}: {
  status: WhatsAppMarketingStatusResponse;
}) {
  const [dot, quality] = QUALITY[status.quality];
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2.5 text-[13px] text-(--muted) sm:px-7",
        dividerClass,
      )}
    >
      {status.phoneNumber ? (
        <span className="font-semibold text-(--text)">
          {status.phoneNumber}
        </span>
      ) : null}
      {status.verifiedName ? <span>{status.verifiedName}</span> : null}
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className={cn("size-2 rounded-full", dot)} />
        {quality}
      </span>
      <span>
        {status.leftNow === null
          ? "No daily limit from Meta"
          : `Can message ${formatCount(status.leftNow)} more people today`}
      </span>
    </div>
  );
}
