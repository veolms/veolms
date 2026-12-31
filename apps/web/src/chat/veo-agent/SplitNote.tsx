import type { VeoAgentCard } from "@veolms/contracts";

import {
  useKeepVeoAgentCardsTogether,
  useVeoAgentCards,
} from "../../services/veo-agent";

const OPEN: ReadonlyArray<VeoAgentCard["state"]> = [
  "pending",
  "needs_input",
  "failed",
];

/**
 * Says that this card is one of several made of one message. The first one
 * puts them back together, while nothing was made from any of them.
 */
export function SplitNote({
  card,
  disabled,
  onError,
}: {
  card: VeoAgentCard;
  disabled: boolean;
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
  // Until the message was read again, which changes this card.
  const working =
    keep.isPending ||
    (keep.isSuccess && keep.data.card.version === card.version);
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
          disabled={disabled || working}
          onClick={() => keep.mutate(card.id, { onError })}
          className="cursor-pointer border-0 bg-transparent p-0 font-semibold text-(--accent-ink) hover:underline disabled:cursor-default disabled:opacity-60"
        >
          {working ? "Putting together…" : "Keep together"}
        </button>
      ) : null}
    </p>
  );
}
