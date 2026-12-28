import { useBrand } from "../store/academyBrand";
import { BellIcon as Bell } from "@phosphor-icons/react/Bell";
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
 * A short offer above the list to get notifications on this device. The
 * words come first; on a narrow panel the buttons take a line of their own.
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
  const { name: academy } = useBrand();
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
      className="mx-4 mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-(--accent-soft) p-3"
    >
      <Bell
        size={20}
        weight="fill"
        className="shrink-0 text-(--accent-ink)"
        aria-hidden="true"
      />
      <p className="m-0 min-w-48 flex-1 text-[13px] leading-snug text-(--text)">
        Get replies and live classes on this device, even when {academy} is
        closed.
      </p>
      <div className="ml-auto flex gap-1">
        <button
          type="button"
          onClick={notNow}
          className="h-9 cursor-pointer rounded-full px-3.5 text-[13px]! font-semibold! text-(--text-secondary) hover:bg-(--hover)"
        >
          Not now
        </button>
        <button
          type="button"
          onClick={() => void allow()}
          disabled={chat.busy}
          className="h-9 cursor-pointer rounded-full bg-(--accent) px-4 text-[13px]! font-semibold! text-(--on-accent,#ffffff) hover:opacity-90 disabled:cursor-default disabled:opacity-60"
        >
          Turn on
        </button>
      </div>
    </div>
  );
}
