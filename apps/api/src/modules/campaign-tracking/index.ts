/** Where visitors and orders come from (docs/campaign-tracking.md). */
export { recordOrderSource } from "./order-source.ts";
export {
  purgeOldVisits,
  VISITS_PAST_KEEPING,
} from "./campaign-tracking.repository.ts";
export { utmWord, withSource } from "./tracked-address.ts";
export { isPreviewBot } from "./visit-channel.ts";
export {
  clearVisitorId,
  readOfferCode,
  readVisitorId,
} from "./visit-cookie.ts";
