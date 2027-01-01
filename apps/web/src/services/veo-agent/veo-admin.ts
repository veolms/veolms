import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  VeoCorrectionApproveRequest,
  VeoCorrectionsResponse,
  VeoOverviewDays,
  VeoOverviewResponse,
} from "@veolms/contracts";

import api from "../../lib/api-client";
import { getApiError } from "../../lib/api-error";
import { veoAgentKeys } from "./veo-agent.keys";

const CORRECTIONS = "/veo-agent/corrections";

/** Null: there is no agent here. */
async function orNull<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    if (getApiError(error).status === 404) return null;
    throw error;
  }
}

/** Its totals of the last days (admins). */
export function useVeoOverview(days: VeoOverviewDays) {
  return useQuery({
    queryKey: [...veoAgentKeys.all, "overview", days],
    queryFn: () =>
      orNull(api.get<VeoOverviewResponse>(`/veo-agent/overview?days=${days}`)),
    staleTime: 30_000,
  });
}

/** What the team changed on its tickets (admins). */
export function useVeoCorrections() {
  return useQuery({
    queryKey: veoAgentKeys.corrections(),
    queryFn: () => orNull(api.get<VeoCorrectionsResponse>(CORRECTIONS)),
    staleTime: 30_000,
  });
}

type Review = { id: string; version: number };

/** Every change answers with all of them. A refused one reads them again. */
function useReview<Input extends Review>(
  action: "approve" | "reject" | "withdraw",
) {
  const client = useQueryClient();
  const queryKey = veoAgentKeys.corrections();
  return useMutation({
    mutationFn: ({ id, ...body }: Input) =>
      api.post<VeoCorrectionsResponse>(`${CORRECTIONS}/${id}/${action}`, body),
    onSuccess: (data) => client.setQueryData(queryKey, data),
    onError: () => client.invalidateQueries({ queryKey }),
  });
}

export const useApproveVeoCorrection = () =>
  useReview<{ id: string } & VeoCorrectionApproveRequest>("approve");
export const useRejectVeoCorrection = () => useReview<Review>("reject");
export const useWithdrawVeoCorrection = () => useReview<Review>("withdraw");
