import { useMutation } from "@tanstack/react-query";
import type {
  RecordVisitRequest,
  RecordVisitResponse,
} from "@veolms/contracts";

import { isClientError, type ApiError } from "../../lib/api-error";
import { visitsService } from "./visits.service";

export function useRecordVisit() {
  return useMutation<RecordVisitResponse, ApiError, RecordVisitRequest>({
    mutationFn: (body) => visitsService.record(body),
    // It carries the visitor's offer, and nobody is there to press again.
    retry: (failures, error) => failures < 2 && !isClientError(error),
  });
}

export function useClaimVisits() {
  return useMutation<unknown, ApiError, void>({
    mutationFn: () => visitsService.claim(),
  });
}
