import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { AssistantInfoResponse } from "@veolms/contracts";

import { chatKeys } from "../chat/chat.keys";
import { assistantKeys } from "./assistant.keys";
import { assistantService } from "./assistant.service";

async function syncAssistantAvatar(
  queryClient: QueryClient,
  avatarUrl: string | null,
) {
  queryClient.setQueryData<AssistantInfoResponse | null>(
    assistantKeys.info(),
    (current) =>
      current?.assistant
        ? { ...current, assistant: { ...current.assistant, avatarUrl } }
        : current,
  );
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: assistantKeys.info() }),
    queryClient.invalidateQueries({ queryKey: chatKeys.rooms() }),
    queryClient.invalidateQueries({ queryKey: [...chatKeys.all, "room"] }),
    queryClient.invalidateQueries({ queryKey: [...chatKeys.all, "messages"] }),
  ]);
}

/** Opens (or finds) your private chat with the assistant. */
export function useOpenAssistant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => assistantService.openConversation(),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: assistantKeys.info() }),
        queryClient.invalidateQueries({ queryKey: chatKeys.rooms() }),
      ]);
    },
  });
}

/** Asks the assistant to stop a running request. */
export function useStopAssistantCard(roomId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (cardId: string) => assistantService.stopCard(cardId),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: assistantKeys.cards(roomId) }),
  });
}

/** Uploads a new profile photo for the assistant (admin only). */
export function useUploadAssistantAvatar() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => assistantService.uploadAvatarPhoto(file),
    onSuccess: ({ avatarUrl }) => syncAssistantAvatar(queryClient, avatarUrl),
  });
}

/** Removes the assistant's custom profile photo (admin only). */
export function useRemoveAssistantAvatar() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => assistantService.removeAvatarPhoto(),
    onSuccess: ({ avatarUrl }) => syncAssistantAvatar(queryClient, avatarUrl),
  });
}
