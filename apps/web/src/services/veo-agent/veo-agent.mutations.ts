import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  CreateSupportTicketResponse,
  VeoAgentCardResponse,
  VeoAgentEditRequest,
  VeoAgentSupportTicketRequest,
  VeoHelpAnswersResponse,
} from "@veolms/contracts";

import { getApiError, type ApiError } from "../../lib/api-error";
import { syncBotProfile } from "../chat/bot-profile";
import { chatKeys } from "../chat/chat.keys";
import { supportKeys } from "../support/support.keys";
import { supportService } from "../support/support.service";
import { taskKeys } from "../tasks/tasks.keys";
import { veoAgentKeys } from "./veo-agent.keys";
import { veoAgentService } from "./veo-agent.service";

/** Every action answers with the card as it is now: put it in place. */
function useCardAction<Input>(
  roomId: string,
  run: (input: Input) => Promise<VeoAgentCardResponse>,
) {
  const client = useQueryClient();
  return useMutation<VeoAgentCardResponse, ApiError, Input>({
    mutationFn: run,
    onSuccess: async ({ card }) => {
      client.setQueryData<{ cards: (typeof card)[] } | undefined>(
        veoAgentKeys.cards(roomId),
        (current) =>
          current
            ? {
                cards: current.cards.map((one) =>
                  one.id === card.id ? card : one,
                ),
              }
            : current,
      );
      // A made (or taken back) task changes the Tasks lists; the agent's
      // own chat message changed too.
      await Promise.all([
        client.invalidateQueries({ queryKey: taskKeys.all }),
        client.invalidateQueries({ queryKey: [...chatKeys.all, "messages"] }),
      ]);
    },
  });
}

export const useConfirmVeoAgentCard = (roomId: string) =>
  useCardAction(roomId, (cardId: string) => veoAgentService.confirm(cardId));
export const useCancelVeoAgentCard = (roomId: string) =>
  useCardAction(roomId, (cardId: string) => veoAgentService.cancel(cardId));
export const useUndoVeoAgentCard = (roomId: string) =>
  useCardAction(roomId, (cardId: string) => veoAgentService.undo(cardId));
export const useRetryVeoAgentCard = (roomId: string) =>
  useCardAction(roomId, (cardId: string) => veoAgentService.retry(cardId));
export const useAnswerVeoAgentCard = (roomId: string) =>
  useCardAction(roomId, (input: { cardId: string; optionId: string }) =>
    veoAgentService.answer(input.cardId, input.optionId),
  );
export const useEditVeoAgentCard = (roomId: string) =>
  useCardAction(
    roomId,
    (input: { cardId: string; body: VeoAgentEditRequest }) =>
      veoAgentService.edit(input.cardId, input.body),
  );

/**
 * Sends the support form in place of a card. A card that was read again
 * meanwhile is another one now: the report goes on its own.
 */
export function useSendVeoSupportForm() {
  const client = useQueryClient();
  return useMutation<
    CreateSupportTicketResponse & { leftOutFiles?: string[] },
    ApiError,
    VeoAgentSupportTicketRequest & { cardId: string }
  >({
    mutationFn: async ({ cardId, ...form }) => {
      try {
        return await veoAgentService.sendSupportForm(cardId, form);
      } catch (error) {
        if (getApiError(error).status !== 404) throw error;
        return await supportService.createTicket(form.ticket);
      }
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: supportKeys.all });
      void client.invalidateQueries({
        queryKey: [...veoAgentKeys.all, "cards"],
      });
    },
  });
}

export function useSetVeoAgentFeature() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: veoAgentService.setFeature,
    onSuccess: (data) => client.setQueryData(veoAgentKeys.features(), data),
  });
}

/** Every change answers with the whole list. A refused one reads it again. */
function useHelpAction<Input>(
  run: (input: Input) => Promise<VeoHelpAnswersResponse>,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (data) => client.setQueryData(veoAgentKeys.help(), data),
    onError: () => client.invalidateQueries({ queryKey: veoAgentKeys.help() }),
  });
}

export const useAddVeoHelpAnswer = () => useHelpAction(veoAgentService.addHelp);
export const useAddVeoHelpStarters = () =>
  useHelpAction<void>(veoAgentService.addHelpStarters);
export const useSaveVeoHelpAnswer = () =>
  useHelpAction(veoAgentService.saveHelp);
export const useApproveVeoHelpAnswer = () =>
  useHelpAction(veoAgentService.approveHelp);
export const useWithdrawVeoHelpAnswer = () =>
  useHelpAction(veoAgentService.withdrawHelp);
export const useRemoveVeoHelpAnswer = () =>
  useHelpAction(veoAgentService.removeHelp);

/** Its name and photo, changed for everyone (admins). */
function useProfileAction<
  Input,
  Saved extends { name?: string; avatarUrl?: string | null },
>(run: (input: Input) => Promise<Saved>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (saved) =>
      syncBotProfile(client, veoAgentKeys.info(), "agent", saved),
  });
}

export const useRenameVeoAgent = () =>
  useProfileAction((name: string) => veoAgentService.rename(name));
export const useUploadVeoAgentAvatar = () =>
  useProfileAction((file: File) => veoAgentService.uploadAvatarPhoto(file));
export const useRemoveVeoAgentAvatar = () =>
  useProfileAction<void, { avatarUrl: string | null }>(() =>
    veoAgentService.removeAvatarPhoto(),
  );

/** Opens (or finds) your private chat with the agent. */
export function useOpenVeoAgent() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => veoAgentService.openConversation(),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: veoAgentKeys.info() }),
        client.invalidateQueries({ queryKey: chatKeys.rooms() }),
      ]);
    },
  });
}
