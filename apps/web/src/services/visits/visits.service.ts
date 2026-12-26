import type {
  LinkOfferResponse,
  RecordVisitRequest,
  RecordVisitResponse,
} from "@veolms/contracts";
import { api } from "../../lib/api-client";

/** Where visitors come from (docs/campaign-tracking.md). */
export const visitsService = {
  record(body: RecordVisitRequest): Promise<RecordVisitResponse> {
    return api.post<RecordVisitResponse>("/visits", body);
  },

  /** What a link opened before gives now, over every course. */
  offer(linkId: string): Promise<LinkOfferResponse> {
    return api.get<LinkOfferResponse>(`/visits/offers/${linkId}`);
  },

  /** Ties this browser's visits to the account just signed in. */
  claim(): Promise<unknown> {
    return api.post<unknown>("/visits/claim");
  },
};
