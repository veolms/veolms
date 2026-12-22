import { ChatsCircleIcon as ChatsCircle } from "@phosphor-icons/react/ChatsCircle";
import { useState } from "react";

import { useCurrentUser } from "../services/auth";
import { useChatNotifications } from "../services/webPush";

const SNOOZE_KEY = "notifications.push-offer.snoozed-until";
const SNOOZE_MS = 30 * 86_400_000;

function snoozed(): boolean {
  try {
    return Number(localStorage.getItem(SNOOZE_KEY) ?? 0) > Date.now();
  } catch {
    return false;
  }
}

/**
 * A one-line offer above the list to get notifications on this device.
 * Shown only once there is something worth being told about, gone once they
 * are on, in the Android app (it has its own), and for 30 days after
 * "Not now".
 */
export function ChatNotificationsCard({
  show,
  onNotice,
}: {
  /** False while nothing is unread: no reason to ask yet. */
  show: boolean;
  onNotice?: (message: string) => void;
}) {
  const me = useCurrentUser();
  const chat = useChatNotifications(me.data?.id);
  const [hidden, setHidden] = useState(snoozed);
  if (!show || hidden || chat.on || chat.blocked || chat.support === "in-app")
    return null;

  async function allow() {
    const result = await chat.setOn(true);
    if (result) onNotice?.(result);
  }

  function notNow() {
    try {
      localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_MS));
    } catch {
      // Private mode: it just asks again next visit.
    }
    setHidden(true);
  }

  return (
    <div
      role="region"
      aria-label="Notifications on this device"
      className="mx-4 mt-3 flex items-center gap-3 rounded-xl bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] py-2.5 pl-3 pr-2 sm:mx-5"
    >
      <ChatsCircle
        size={20}
        weight="fill"
        className="shrink-0 text-(--accent-ink,var(--accent))"
        aria-hidden="true"
      />
      <p className="m-0 min-w-0 flex-1 text-[13px] leading-snug text-(--text-secondary)">
        Get replies and live classes on this device, even when ProCodrr is
        closed.
      </p>
      <button
        type="button"
        onClick={notNow}
        className="shrink-0 cursor-pointer rounded-full px-2.5 py-1.5 text-xs font-semibold text-(--muted) hover:bg-(--hover) hover:text-(--text)"
      >
        Not now
      </button>
      <button
        type="button"
        onClick={() => void allow()}
        disabled={chat.busy}
        className="shrink-0 cursor-pointer rounded-full bg-(--accent) px-3 py-1.5 text-xs font-semibold text-(--on-accent,#ffffff) hover:opacity-90 disabled:cursor-default disabled:opacity-60"
      >
        Turn on
      </button>
    </div>
  );
}
