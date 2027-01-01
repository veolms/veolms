import { CalendarBlankIcon as Calendar } from "@phosphor-icons/react/CalendarBlank";
import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";

import { Button } from "../../components/Button";
import { peopleCount } from "../people/peopleWords";

/** "Send to 28 people", or "Schedule". */
export function SendButton({
  count,
  later,
  disabled,
  isPending,
  onSend,
}: {
  /** Undefined while they are being counted. */
  count: number | undefined;
  later: boolean;
  disabled: boolean;
  isPending: boolean;
  onSend: () => void;
}) {
  const Icon = later ? Calendar : Send;
  return (
    <Button
      disabled={disabled || isPending || count === undefined}
      aria-busy={isPending}
      onClick={onSend}
    >
      <Icon size={16} weight="bold" />
      {isPending
        ? later
          ? "Scheduling…"
          : "Sending…"
        : later
          ? "Schedule"
          : count
            ? `Send to ${peopleCount(count)}`
            : "Send"}
    </Button>
  );
}
