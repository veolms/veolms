import type { WhatsAppChat } from "@veolms/contracts";
import { memo } from "react";

import { cn } from "../../lib/utils";
import { ChatAvatar } from "../ChatAvatar";
import { listTime } from "../chatFormat";
import { personOf, previewOf } from "./whatsappChatFormat";
import { WhatsAppTicks } from "./WhatsAppTicks";

/** A conversation in the list, in Chat's row's shape. */
export const WhatsAppChatRow = memo(function WhatsAppChatRow({
  chat,
  selected,
  onSelect,
}: {
  chat: WhatsAppChat;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const last = chat.lastMessage;
  const unread = chat.unreadCount > 0;
  const { title, unnamed } = personOf(chat);
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(chat.id)}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "flex h-18 w-full cursor-pointer items-center gap-3 rounded-xl border-0 px-2.5 text-left text-(--text) transition-colors",
          selected
            ? "bg-(--chat-selected)"
            : "bg-transparent hover:bg-(--chat-hover)",
        )}
      >
        <ChatAvatar
          name={title}
          url={chat.student?.avatarUrl ?? null}
          unnamed={unnamed}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-baseline gap-2">
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-[1rem]",
                unread ? "font-semibold" : "font-medium",
              )}
            >
              {title}
            </span>
            <span
              className={cn(
                "shrink-0 text-[0.74rem] tabular-nums",
                unread ? "font-semibold text-(--accent-ink)" : "text-(--muted)",
              )}
            >
              {last ? listTime(last.at) : ""}
            </span>
          </span>
          <span className="flex h-5 items-center gap-1 text-[0.86rem] text-(--muted)">
            {last?.direction === "outgoing" ? (
              <WhatsAppTicks status={last.status} />
            ) : null}
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                unread && "text-(--text-secondary)",
              )}
            >
              {last ? previewOf(last) : ""}
            </span>
            {unread ? (
              <span
                className="min-w-5 shrink-0 rounded-full bg-(--accent) px-1.5 text-center text-[0.72rem] leading-5 font-bold text-(--on-accent) tabular-nums"
                aria-label={`${chat.unreadCount} unread`}
              >
                {chat.unreadCount > 99 ? "99+" : chat.unreadCount}
              </span>
            ) : null}
          </span>
        </span>
      </button>
    </li>
  );
});
