import type {
  RecordVisitRequest,
  RecordVisitResponse,
} from "@veolms/contracts";
import { api } from "../../lib/api-client";

/** Where visitors come from (docs/campaign-tracking.md). */
export const visitsService = {
  record(body: RecordVisitRequest): Promise<RecordVisitResponse> {
    return api.post<RecordVisitResponse>("/visits", body);
  },

  /** Ties this browser's visits to the account just signed in. */
  claim(): Promise<unknown> {
    return api.post<unknown>("/visits/claim");
  },
};
