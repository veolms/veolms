import type { VeoAgentCard } from "@veolms/contracts";

import { useMutationState } from "@tanstack/react-query";

import {
  useKeepVeoAgentCardsTogether,
  useVeoAgentCards,
  veoAgentKeys,
} from "../../services/veo-agent";

const OPEN: ReadonlyArray<VeoAgentCard["state"]> = [
  "pending",
  "needs_input",
  "failed",
];

/**
 * Whether the message of this card is being put back together: until it was
 * read again, which changes the card, nothing else is done with any of them.
 */
export function useBeingJoined(card: VeoAgentCard): boolean {
  const joins = useMutationState({
    filters: { mutationKey: veoAgentKeys.keepTogether(card.roomId) },
    select: ({ state }) => ({
      status: state.status,
      result: state.data as { card: VeoAgentCard } | undefined,
      cardId: state.variables as string | undefined,
    }),
  });
  const { data } = useVeoAgentCards(card.group ? card.roomId : null);
  if (!card.group) return false;
  return joins.some(({ status, result, cardId }) => {
    const first = data?.cards.find((one) => one.id === cardId);
    return (
      first?.sourceSeq === card.sourceSeq &&
      (status === "pending" ||
        (status === "success" && result?.card.version === first.version))
    );
  });
}

/**
 * Says that this card is one of several made of one message. The first one
 * puts them back together, while nothing was made from any of them.
 */
export function SplitNote({
  card,
  disabled,
  joining,
  onError,
}: {
  card: VeoAgentCard;
  disabled: boolean;
  joining: boolean;
  onError: (error: unknown) => void;
}) {
  const { group } = card;
  const { data } = useVeoAgentCards(group ? card.roomId : null);
  const keep = useKeepVeoAgentCardsTogether(card.roomId);
  if (!group || !OPEN.includes(card.state)) return null;
  const together = (data?.cards ?? []).filter(
    (one) => one.sourceSeq === card.sourceSeq && one.group,
  );
  const canKeep =
    group.number === 1 &&
    together.length === group.of &&
    together.every((one) => OPEN.includes(one.state));
  return (
    <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8rem] text-(--muted)">
      <span>
        {group.number === 1
          ? `Your message has ${group.of} separate requests. This is 1 of ${group.of}.`
          : `${group.number} of ${group.of} from your message.`}
      </span>
      {canKeep ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => keep.mutate(card.id, { onError })}
          className="-my-2 min-h-11 cursor-pointer border-0 bg-transparent px-1 font-semibold text-(--accent-ink) hover:underline disabled:cursor-default disabled:opacity-60"
        >
          {joining ? "Putting together…" : "Keep together"}
        </button>
      ) : null}
    </p>
  );
}
