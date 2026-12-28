import { academyName, useBrand } from "../store/academyBrand";
import { ChatsCircleIcon as ChatsCircle } from "@phosphor-icons/react/ChatsCircle";
import { WhatsappLogoIcon as WhatsappLogo } from "@phosphor-icons/react/WhatsappLogo";
import { useEffect } from "react";
import { useNavigate } from "react-router";

import { cn } from "../lib/utils";
import { useWhatsAppUnreadChats } from "../services/whatsapp-chats/whatsapp-chats.summary";
import { loadWhatsAppChatPage } from "./whatsapp/loadWhatsAppChatPage";

type Side = "chats" | "whatsapp";

const TITLES: Record<Side, string> = {
  get chats() {
    return `${academyName()} Chats`;
  },
  whatsapp: "WhatsApp Chats",
};

/** The list's title and, for those who answer WhatsApp, the switch to it. */
export function ChatHeading({
  side,
  withWhatsApp,
}: {
  side: Side;
  withWhatsApp: boolean;
}) {
  useBrand();
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      {/* Both titles take their room, so the switch stays where it was. */}
      <h1
        className={cn(
          "m-0 grid min-w-0 font-bold tracking-[-0.01em] text-(--text)",
          // As large as fits whole beside the switch in a list this wide.
          withWhatsApp
            ? "text-[1rem] @[20.5rem]/chat-head:text-[1.2rem] @[22rem]/chat-head:text-[1.4rem]"
            : "text-[1.2rem] @[18rem]/chat-head:text-[1.4rem]",
        )}
      >
        {withWhatsApp ? (
          <span
            aria-hidden="true"
            className="invisible col-start-1 row-start-1 truncate"
          >
            {TITLES[side === "chats" ? "whatsapp" : "chats"]}
          </span>
        ) : null}
        <span className="col-start-1 row-start-1 truncate">{TITLES[side]}</span>
      </h1>
      {withWhatsApp ? <WhatsAppSwitch on={side === "whatsapp"} /> : null}
    </div>
  );
}

/** Off: our own chats. On: WhatsApp. Both icons show, so it says which. */
function WhatsAppSwitch({ on }: { on: boolean }) {
  useBrand();
  const navigate = useNavigate();
  const unread = useWhatsAppUnreadChats(true);
  const waiting = on ? 0 : unread;
  const Current = on ? WhatsappLogo : ChatsCircle;
  // Ready before it is pressed; a failure is tried again by the page itself.
  useEffect(() => {
    void loadWhatsAppChatPage().catch(() => undefined);
  }, []);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={
        waiting ? `WhatsApp chats, ${waiting} unread` : "WhatsApp chats"
      }
      title={on ? `Open ${TITLES.chats}` : `Open ${TITLES.whatsapp}`}
      onClick={() => void navigate(on ? "/chat" : "/chat/whatsapp")}
      className="group inline-flex h-11 shrink-0 cursor-pointer items-center rounded-full border-0 bg-transparent p-0 outline-none"
    >
      <span
        className={cn(
          "relative flex h-7 w-13 items-center justify-between rounded-full px-1.5 group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-(--accent)",
          on
            ? "bg-[#1fa855] text-white"
            : "bg-[color-mix(in_srgb,var(--text)_16%,transparent)] text-(--text-secondary)",
        )}
      >
        <ChatsCircle size={16} weight="fill" aria-hidden="true" />
        <WhatsappLogo size={16} weight="bold" aria-hidden="true" />
        <span
          className={cn(
            "absolute top-0.5 inline-flex size-6 items-center justify-center rounded-full bg-white shadow-sm",
            on ? "right-0.5 text-[#1fa855]" : "left-0.5 text-[#3b5bdb]",
          )}
        >
          <Current size={16} weight={on ? "bold" : "fill"} aria-hidden="true" />
        </span>
        {waiting ? (
          <span
            aria-hidden="true"
            className="absolute -top-2 -right-2 min-w-4.5 rounded-full bg-red-600 px-1 text-center text-[0.66rem] leading-4.5 font-bold text-white tabular-nums"
          >
            {waiting > 99 ? "99+" : waiting}
          </span>
        ) : null}
      </span>
    </button>
  );
}
