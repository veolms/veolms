import type { MarketingAudience } from "@veolms/contracts";

import { useDebounce } from "../../hooks/useDebounce";
import { useMarketingAudiencePreview } from "../../services/marketing";
import { audienceIsComplete, type MarketingChannel } from "../marketingHelpers";

/**
 * How many people get it. Undefined while it is being counted, so a number of
 * the audience before is never shown as this one's.
 */
export function useAudienceTotal(
  channel: MarketingChannel,
  audience: MarketingAudience | null,
) {
  const settled = useDebounce(audience, 400);
  const list = useMarketingAudiencePreview(
    channel,
    settled && audienceIsComplete(settled)
      ? { audience: settled, show: "everyone" }
      : null,
  );
  return {
    count:
      audience === settled && !list.isPlaceholderData
        ? list.data?.pages[0]?.canGetIt
        : undefined,
    failed: list.isError,
  };
}
