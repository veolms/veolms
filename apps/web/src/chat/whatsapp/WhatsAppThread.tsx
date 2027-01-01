import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import type { WhatsAppChatMessage } from "@veolms/contracts";
import { Fragment, useEffect } from "react";

import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import { dayLabel, sameDay } from "../chatFormat";
import { ChatThreadSkeleton } from "../ChatSkeletons";
import { DAY_PILL } from "../chatTheme";
import { messageKey, useThreadScroll } from "./useThreadScroll";
import { WhatsAppBubble } from "./WhatsAppBubble";

export function WhatsAppThread({
  messages,
  viewerId,
  hasOlder,
  loadingOlder,
  onLoadOlder,
  onRetry,
  onAtBottom,
}: {
  /** Oldest first. */
  messages: WhatsAppChatMessage[];
  viewerId: string | null;
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onRetry?: ((message: WhatsAppChatMessage) => void) | undefined;
  onAtBottom: (atBottom: boolean) => void;
}) {
  const { boxRef, onScroll, atBottom, unseen, toBottom } =
    useThreadScroll(messages);
  useEffect(() => onAtBottom(atBottom), [atBottom, onAtBottom]);

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={boxRef}
        onScroll={onScroll}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        aria-label="Messages"
        tabIndex={0}
        className="absolute inset-0 overflow-x-hidden overflow-y-auto overscroll-contain py-3 [overflow-anchor:none] [scrollbar-gutter:stable]"
      >
        <InfiniteListEnd
          hasNextPage={hasOlder}
          isFetchingNextPage={loadingOlder}
          fetchNextPage={onLoadOlder}
          label="messages"
          loading={
            <div className="flex h-40">
              <ChatThreadSkeleton />
            </div>
          }
        />
        {messages.map((message, index) => {
          const previous = messages[index - 1];
          const newDay = !previous || !sameDay(previous.at, message.at);
          const firstOfRun =
            newDay ||
            previous.direction !== message.direction ||
            previous.sentBy?.id !== message.sentBy?.id;
          return (
            <Fragment key={messageKey(message)}>
              {newDay ? (
                <div className="mt-3 mb-0.5 flex justify-center">
                  <span className={DAY_PILL}>{dayLabel(message.at)}</span>
                </div>
              ) : null}
              <WhatsAppBubble
                message={message}
                firstOfRun={firstOfRun}
                viewerId={viewerId}
                onRetry={
                  message.type === "text" && message.text ? onRetry : undefined
                }
              />
            </Fragment>
          );
        })}
      </div>
      {!atBottom ? (
        <button
          type="button"
          onClick={() => toBottom("smooth")}
          aria-label={
            unseen > 0
              ? `${unseen} new messages, scroll to bottom`
              : "Scroll to bottom"
          }
          className="absolute right-5 bottom-4 inline-flex size-11 cursor-pointer items-center justify-center rounded-full border-0 bg-(--chat-in) text-(--muted) shadow-[0_2px_8px_rgb(0_0_0/0.25)] hover:text-(--text)"
        >
          <CaretDown size={22} />
          {unseen > 0 ? (
            <span className="absolute -top-1.5 -right-1 min-w-5 rounded-full bg-(--accent) px-1.5 text-[0.68rem] leading-5 font-bold text-(--on-accent)">
              {unseen}
            </span>
          ) : null}
        </button>
      ) : null}
    </div>
  );
}
