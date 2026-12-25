import { useMutation } from "@tanstack/react-query";
import type {
  RecordVisitRequest,
  RecordVisitResponse,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { visitsService } from "./visits.service";

export function useRecordVisit() {
  return useMutation<RecordVisitResponse, ApiError, RecordVisitRequest>({
    mutationFn: (body) => visitsService.record(body),
  });
}

export function useClaimVisits() {
  return useMutation<unknown, ApiError, void>({
    mutationFn: () => visitsService.claim(),
  });
}
