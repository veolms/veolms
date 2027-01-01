import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AssistantCard } from "@veolms/contracts";
import { useEffect, useMemo, useRef } from "react";

import { getApiError } from "../../lib/api-error";
import { assistantKeys } from "./assistant.keys";
import { assistantService } from "./assistant.service";

/**
 * Whether you may use the assistant, your chat with it, and whether its
 * agent is online. Turned off (404) or signed out, it is simply unavailable.
 */
export function useAssistantInfo(enabled = true) {
  return useQuery({
    queryKey: assistantKeys.info(),
    queryFn: async () => {
      try {
        return await assistantService.getInfo();
      } catch (error) {
        if (getApiError(error).status === 404) return null;
        throw error;
      }
    },
    enabled,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
  });
}

/** The name chosen for the assistant in Chat settings. */
export function useAssistantName(enabled = true): string {
  return useAssistantInfo(enabled).data?.assistant?.name ?? "Claude";
}

/** Your assistant chat's id, or null (not available or not opened yet). */
export function useAssistantRoomId(): string | null {
  const info = useAssistantInfo();
  return info.data?.available ? info.data.roomId : null;
}

/**
 * The status cards of an assistant chat, by the number of their message:
 * every card back to `fromSeq`, the oldest message the chat has loaded, so
 * a long conversation's older replies keep theirs as you scroll back.
 */
export function useAssistantCards(roomId: string | null, fromSeq?: number) {
  const client = useQueryClient();
  const from = useRef(fromSeq);
  from.current = fromSeq;
  // How far back the cards loaded last reach.
  const loadedFrom = useRef<number | undefined>(undefined);
  const query = useQuery({
    queryKey: assistantKeys.cards(roomId ?? "none"),
    queryFn: async () => {
      const reach = from.current;
      const list = await assistantService.listCards(roomId!, reach);
      // Only a load that worked counts (a failed one is tried again).
      loadedFrom.current = reach;
      return list;
    },
    enabled: Boolean(roomId),
    staleTime: 10_000,
    // Live changes come over the chat stream; while a reply is running a
    // slow check catches anything the stream missed.
    refetchInterval: (query) =>
      query.state.data?.cards.some(
        (card) => !["done", "failed", "stopped"].includes(card.state),
      )
        ? 20_000
        : false,
  });
  // Older messages loaded than the cards reach: load the cards again.
  const loaded = Boolean(query.data);
  useEffect(() => {
    if (!roomId || fromSeq === undefined || !loaded) return;
    const reach = loadedFrom.current;
    if (reach !== undefined && reach <= fromSeq) return;
    void client.invalidateQueries({ queryKey: assistantKeys.cards(roomId) });
  }, [client, roomId, fromSeq, loaded]);
  const bySeq = useMemo(() => {
    const map = new Map<number, AssistantCard>();
    for (const card of query.data?.cards ?? []) {
      if (card.messageSeq !== null) map.set(card.messageSeq, card);
    }
    return map;
  }, [query.data]);
  return { ...query, bySeq };
}
