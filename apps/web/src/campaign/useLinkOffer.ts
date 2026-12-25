import type { LinkOffer } from "@veolms/contracts";

import { useCurrentLinkOffer } from "../services/visits";
import { useKeptLinkOffer } from "./linkOfferStore";

/**
 * The kept link's offer as the server has it now, with every course's price;
 * null without one, or once its coupon no longer works.
 */
export function useLinkOffer(): LinkOffer | null {
  const kept = useKeptLinkOffer();
  const { data } = useCurrentLinkOffer(kept?.linkId);
  return kept && data?.offer?.coupon?.state === "active" ? data.offer : null;
}
