import { useNow } from "../../workshops/useNow";

/** "42 min left" on a timed day; "Time is up" once it is over. */
export function MinutesLeft({ endsAt }: { endsAt: string }) {
  const left = new Date(endsAt).getTime() - useNow(10_000);
  return (
    <span className="font-semibold whitespace-nowrap text-(--gold)">
      {left > 0 ? `${Math.ceil(left / 60_000)} min left` : "Time is up"}
    </span>
  );
}
