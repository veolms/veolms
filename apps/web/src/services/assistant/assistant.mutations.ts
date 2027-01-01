import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ASSISTANT_DEFAULT_OPTIONS,
  type AssistantInfoResponse,
  type AssistantOptionsRequest,
} from "@veolms/contracts";

import { syncBotProfile } from "../chat/bot-profile";
import { chatKeys } from "../chat/chat.keys";
import { assistantKeys } from "./assistant.keys";
import { assistantService } from "./assistant.service";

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
    onSuccess: (saved) =>
      syncBotProfile(queryClient, assistantKeys.info(), "assistant", saved),
  });
}

/** Removes the assistant's custom profile photo (admin only). */
export function useRemoveAssistantAvatar() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => assistantService.removeAvatarPhoto(),
    onSuccess: (saved) =>
      syncBotProfile(queryClient, assistantKeys.info(), "assistant", saved),
  });
}

/** Your model and effort for the next requests: shown at once, then saved. */
export function useSetAssistantOptions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: AssistantOptionsRequest) =>
      assistantService.setOptions(input),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: assistantKeys.info() });
      const before = queryClient.getQueryData<AssistantInfoResponse | null>(
        assistantKeys.info(),
      );
      queryClient.setQueryData<AssistantInfoResponse | null>(
        assistantKeys.info(),
        (current) =>
          current
            ? {
                ...current,
                options: {
                  ...(current.options ?? ASSISTANT_DEFAULT_OPTIONS),
                  ...input,
                },
              }
            : current,
      );
      return { before };
    },
    onError: (_error, _input, context) => {
      if (context) {
        queryClient.setQueryData(assistantKeys.info(), context.before);
      }
    },
    onSuccess: ({ options }) =>
      queryClient.setQueryData<AssistantInfoResponse | null>(
        assistantKeys.info(),
        (current) => (current ? { ...current, options } : current),
      ),
  });
}

/** Renames the assistant for everyone (admins). */
export function useRenameAssistant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => assistantService.rename(name),
    onSuccess: (saved) =>
      syncBotProfile(queryClient, assistantKeys.info(), "assistant", saved),
  });
}
