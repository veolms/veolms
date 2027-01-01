/**
 * The unread count for Chat's badge. Apart from the rest of the service, so
 * the app shell takes nothing else of WhatsApp with it.
 */
import { useQuery } from "@tanstack/react-query";
import type { WhatsAppChatSummary } from "@veolms/contracts";

import { api } from "../../lib/api-client";
import { whatsAppChatKeys } from "./whatsapp-chats.keys";

export function useWhatsAppUnreadChats(enabled: boolean): number {
  const summary = useQuery({
    queryKey: whatsAppChatKeys.summary(),
    queryFn: () => api.get<WhatsAppChatSummary>("/whatsapp/chats/summary"),
    enabled,
    // The live stream says when it changes; this is the safety net.
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: true,
  });
  return enabled ? (summary.data?.unreadChats ?? 0) : 0;
}
