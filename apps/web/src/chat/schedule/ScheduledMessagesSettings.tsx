import { CHAT_SCHEDULED_LIMIT_MAX } from "@veolms/contracts";
import { MinusIcon as Minus } from "@phosphor-icons/react/Minus";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { useId, useState } from "react";

import { LoadError } from "../../components/LoadError";
import { getApiError } from "../../lib/api-error";
import {
  useChatPlatformSettings,
  useUpdateChatPlatformSettings,
} from "../../services/chat";

const stepButton =
  "grid h-11 w-10.5 cursor-pointer place-items-center rounded-xl border-0 bg-transparent text-(--text) hover:bg-(--chat-hover) focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-(--accent) disabled:cursor-default disabled:bg-transparent disabled:opacity-35";

/** Settings › Scheduled messages (chat managers): how many may wait. */
export function ScheduledMessagesSettings({
  onToast,
}: {
  onToast: (message: string) => void;
}) {
  const id = useId();
  const settings = useChatPlatformSettings();
  const update = useUpdateChatPlatformSettings();
  /** What is typed in the box; the saved number while nothing is. */
  const [typed, setTyped] = useState<string | null>(null);

  if (settings.isError && !settings.data) {
    return (
      <LoadError
        compact
        subject="the Scheduled messages settings"
        retrying={settings.isFetching}
        onRetry={() => void settings.refetch()}
      />
    );
  }
  if (!settings.data) {
    return (
      <div className="px-4 py-4" aria-busy="true">
        <div className="h-12 animate-pulse rounded-xl bg-(--chat-hover) motion-reduce:animate-none" />
      </div>
    );
  }
  const saved = settings.data.maxScheduledPerPerson;
  // While it is saved the box already shows the new number.
  const limit = update.isPending
    ? (update.variables.maxScheduledPerPerson ?? saved)
    : saved;

  function save(next: number) {
    setTyped(null);
    if (next === limit) return;
    update.mutate(
      { maxScheduledPerPerson: next },
      {
        onSuccess: () => onToast(`Saved. Up to ${next} per person`),
        onError: (error) =>
          onToast(getApiError(error).message || "Couldn’t save that."),
      },
    );
  }
  function saveTyped() {
    if (typed === null) return;
    const next = /^\d+$/.test(typed.trim()) ? Number(typed) : 0;
    if (next >= 1 && next <= CHAT_SCHEDULED_LIMIT_MAX) {
      save(next);
      return;
    }
    setTyped(null);
    onToast(`Choose a number from 1 to ${CHAT_SCHEDULED_LIMIT_MAX}`);
  }

  return (
    <>
      <p className="m-0 px-4 pt-3 pb-2 text-[0.84rem] leading-snug text-(--muted)">
        People type /schedule in a chat to send a message later.
      </p>
      <div className="flex w-full items-center gap-4 rounded-xl px-4 py-3.5 text-left">
        <span className="min-w-0 flex-1">
          <label htmlFor={id} className="block text-[0.95rem] text-(--text)">
            Waiting per person
          </label>
          <span className="mt-0.5 block text-[0.8rem] leading-snug text-(--muted)">
            All chats together
          </span>
        </span>
        <span className="flex h-11 shrink-0 items-center rounded-xl bg-(--chat-input)">
          <button
            type="button"
            aria-label="One less"
            disabled={limit <= 1}
            onClick={() => save(limit - 1)}
            className={stepButton}
          >
            <Minus size={16} weight="regular" />
          </button>
          <input
            id={id}
            type="text"
            inputMode="numeric"
            maxLength={3}
            autoComplete="off"
            aria-describedby={`${id}-note`}
            value={typed ?? limit}
            onChange={(event) => setTyped(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            onBlur={saveTyped}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
            className="h-11 w-10 border-0 bg-transparent p-0 text-center text-base! font-semibold! text-(--text) tabular-nums outline-none focus:shadow-[inset_0_-2px_var(--accent)]"
          />
          <button
            type="button"
            aria-label="One more"
            disabled={limit >= CHAT_SCHEDULED_LIMIT_MAX}
            onClick={() => save(limit + 1)}
            className={stepButton}
          >
            <Plus size={16} weight="regular" />
          </button>
        </span>
      </div>
      <p
        id={`${id}-note`}
        className="m-0 px-4 pt-1 text-[0.8rem] leading-snug text-(--muted)"
      >
        From 1 to {CHAT_SCHEDULED_LIMIT_MAX}. A lower number never deletes a
        message that already waits.
      </p>
    </>
  );
}
