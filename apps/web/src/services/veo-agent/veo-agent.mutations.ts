import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
  VeoAgentCardResponse,
  VeoAgentEditRequest,
} from "@veolms/contracts";

import type { ApiError } from "../../lib/api-error";
import { chatKeys } from "../chat/chat.keys";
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
