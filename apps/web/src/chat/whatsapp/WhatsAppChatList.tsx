import type { WhatsAppChatFilter } from "@veolms/contracts";
import { NotePencilIcon as NotePencil } from "@phosphor-icons/react/NotePencil";
import { useState } from "react";

import { Button } from "../../components/Button";
import { FilterChips } from "../../components/FilterChips";
import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import { useDebounce } from "../../hooks/useDebounce";
import { shownNumber } from "../../marketing/whatsapp/templates/shownNumber";
import { productName } from "../../routing/routeDescriptors";
import {
  useStartWhatsAppChat,
  useWhatsAppChats,
  useWhatsAppUnreadChats,
} from "../../services/whatsapp-chats";
import { chatIconButton, SearchBox } from "../ChatControls";
import { ChatListSkeleton } from "../ChatSkeletons";
import { ChatSwitch } from "../ChatSwitch";
import { NewWhatsAppChatPanel } from "./NewWhatsAppChatPanel";
import { typedNumber } from "./typedNumber";
import { WhatsAppChatRow } from "./WhatsAppChatRow";

const FILTERS: Array<{ id: WhatsAppChatFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "unanswered", label: "Unanswered" },
];

const EMPTY: Record<WhatsAppChatFilter, string> = {
  all: "No one has written on WhatsApp yet.",
  unread: "No unread chats. You’re all caught up.",
  unanswered: "Everything is answered.",
};

export const WHATSAPP_SEARCH_ID = "whatsapp-chat-search";

export function WhatsAppChatList({
  selectedId,
  onSelect,
  starting,
  onStarting,
  onToast,
}: {
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** The "New chat" panel is over the list. */
  starting: boolean;
  onStarting: (starting: boolean) => void;
  onToast: (message: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<WhatsAppChatFilter>("all");
  const term = useDebounce(search.trim(), 300);
  const list = useWhatsAppChats({ filter, search: term || undefined });
  const unread = useWhatsAppUnreadChats(true);
  const { chats } = list;
  const start = useStartWhatsAppChat();
  // A search that finds nobody may be a number to write to.
  const number = term && list.data && !chats.length ? typedNumber(term) : null;

  if (starting)
    return (
      <NewWhatsAppChatPanel
        onBack={() => onStarting(false)}
        onStarted={onSelect}
      />
    );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="@container/chat-head flex h-16 shrink-0 items-center pr-2 pl-5">
        <h1 className="m-0 min-w-0 flex-1 truncate text-[1.2rem] font-bold tracking-[-0.01em] text-(--text) @[18rem]/chat-head:text-[1.4rem]">
          {productName} Chats
        </h1>
        <button
          type="button"
          className={`${chatIconButton} size-11`}
          onClick={() => onStarting(true)}
          aria-label="New chat"
          title="New chat (Ctrl+Alt+N)"
        >
          <NotePencil size={24} />
        </button>
      </div>
      <ChatSwitch value="whatsapp" />
      <SearchBox
        id={WHATSAPP_SEARCH_ID}
        value={search}
        onChange={setSearch}
        label="Search WhatsApp chats"
        placeholder="Search name or number"
        onEnter={() => chats[0] && onSelect(chats[0].id)}
        shortcut
      />
      <FilterChips
        ariaLabel="Filter chats"
        value={filter}
        onChange={setFilter}
        className="shrink-0 px-3 pt-1 pb-3"
        items={FILTERS.map((item) => ({
          ...item,
          count: item.id === "unread" ? unread : undefined,
        }))}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 [scrollbar-gutter:stable]">
        {list.isPending ? <ChatListSkeleton /> : null}
        <ul
          className="m-0 flex list-none flex-col gap-0.5 p-0"
          aria-label="WhatsApp chats"
        >
          {chats.map((chat) => (
            <WhatsAppChatRow
              key={chat.id}
              chat={chat}
              selected={chat.id === selectedId}
              onSelect={onSelect}
            />
          ))}
        </ul>
        <InfiniteListEnd
          hasNextPage={list.hasNextPage}
          isFetchingNextPage={list.isFetchingNextPage}
          fetchNextPage={list.fetchNextPage}
          label="chats"
          loading={<ChatListSkeleton />}
        />
        {list.isError && !list.data ? (
          <div role="alert" className="px-8 py-12 text-center">
            <p className="m-0 text-[0.9rem] text-(--muted)">
              The chats couldn’t load.
            </p>
            <button
              type="button"
              onClick={() => void list.refetch()}
              className="min-h-11 cursor-pointer border-0 bg-transparent font-semibold text-(--accent-ink) underline"
            >
              Try again
            </button>
          </div>
        ) : list.data && chats.length === 0 ? (
          <p
            role="status"
            className="m-0 px-8 py-12 text-center text-[0.9rem] text-(--muted)"
          >
            {term ? `No chats match “${term}”.` : EMPTY[filter]}
          </p>
        ) : null}
        {number ? (
          <div className="flex justify-center">
            <Button
              variant="helper"
              className="h-11!"
              disabled={start.isPending}
              onClick={() =>
                start.mutate(number, {
                  onSuccess: (chat) => onSelect(chat.id),
                  onError: (error) => onToast(error.message),
                })
              }
            >
              Message {shownNumber(number)}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
