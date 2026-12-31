import { useQuery } from "@tanstack/react-query";

import { getApiError } from "../../lib/api-error";
import { veoAgentKeys } from "./veo-agent.keys";
import { veoAgentService } from "./veo-agent.service";

/** Whether you may use the agent, and your chat with it. Off (404): unavailable. */
export function useVeoAgentInfo(enabled = true) {
  return useQuery({
    queryKey: veoAgentKeys.info(),
    queryFn: async () => {
      try {
        return await veoAgentService.getInfo();
      } catch (error) {
        if (getApiError(error).status === 404) return null;
        throw error;
      }
    },
    enabled,
    staleTime: 30_000,
    retry: false,
  });
}

/** The switches of its AI parts (admins). Null: there is no agent here. */
export function useVeoAgentFeatures() {
  return useQuery({
    queryKey: veoAgentKeys.features(),
    queryFn: async () => {
      try {
        return await veoAgentService.listFeatures();
      } catch (error) {
        // No agent here, or these settings are not theirs to see.
        if ([403, 404].includes(getApiError(error).status ?? 0)) return null;
        throw error;
      }
    },
    staleTime: 30_000,
  });
}

/** Its help answers (admins). Null: there is no agent here. */
export function useVeoHelpAnswers() {
  return useQuery({
    queryKey: veoAgentKeys.help(),
    queryFn: async () => {
      try {
        return await veoAgentService.listHelp();
      } catch (error) {
        if (getApiError(error).status === 404) return null;
        throw error;
      }
    },
    staleTime: 30_000,
  });
}

/** The support form for a message the agent could not read. */
export function useVeoSupportPrefill(cardId: string | null) {
  return useQuery({
    queryKey: veoAgentKeys.prefill(cardId ?? "none"),
    queryFn: () => veoAgentService.getSupportPrefill(cardId!),
    enabled: Boolean(cardId),
    // The form is filled once: words being changed must not be replaced.
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
}

/** The cards of your agent chat, by the number of the message that shows each. */
export function useVeoAgentCards(roomId: string | null) {
  const query = useQuery({
    queryKey: veoAgentKeys.cards(roomId ?? "none"),
    queryFn: () => veoAgentService.listCards(roomId!),
    enabled: Boolean(roomId),
    staleTime: 5_000,
  });
  const bySeq = new Map(
    (query.data?.cards ?? [])
      .filter((card) => card.messageSeq !== null)
      .map((card) => [card.messageSeq as number, card]),
  );
  return { ...query, bySeq };
}
