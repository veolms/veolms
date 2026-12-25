import type { LinkOffer } from "@veolms/contracts";
import { useEffect } from "react";

import { useCurrentLinkOffer } from "../services/visits";
import { followLinkOffer, useKeptLinkOffer } from "./linkOfferStore";

/**
 * The kept link's offer as the server has it now, with every course's price;
 * null without one, or once its coupon no longer works.
 */
export function useLinkOffer(): LinkOffer | null {
  const kept = useKeptLinkOffer();
  const { data } = useCurrentLinkOffer(kept?.linkId);
  const offer = data?.offer ?? null;
  useEffect(() => {
    if (offer) followLinkOffer(offer);
  }, [offer]);
  return kept && offer?.coupon?.state === "active" ? offer : null;
}
