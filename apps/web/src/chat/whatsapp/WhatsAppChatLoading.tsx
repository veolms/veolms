import { ChatFrame } from "../ChatFrame";
import { ChatHeading } from "../ChatHeading";
import { ChatListSkeleton } from "../ChatSkeletons";

/**
 * The WhatsApp page while its code or the person's rights are on their way:
 * in the same frame as Chats, so nothing around the list moves.
 */
export function WhatsAppChatLoading({ withSwitch }: { withSwitch: boolean }) {
  return (
    <ChatFrame
      paneOpen={false}
      list={
        <div className="flex h-full min-h-0 flex-col">
          <div className="@container/chat-head flex h-16 shrink-0 items-center pr-2 pl-5">
            <ChatHeading side="whatsapp" withWhatsApp={withSwitch} />
          </div>
          {/* The room of the search box and the filters. */}
          <div aria-hidden="true" className="h-26 shrink-0" />
          <div className="min-h-0 flex-1 overflow-hidden">
            <ChatListSkeleton />
          </div>
        </div>
      }
      thread={
        <div className="flex-1 bg-[color-mix(in_srgb,var(--text)_2.5%,var(--chat-bg))]" />
      }
    />
  );
}
