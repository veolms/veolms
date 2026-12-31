import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { XIcon as X } from "@phosphor-icons/react/X";
import { useEffect, useState, type ReactNode } from "react";

import { useDebounce } from "../hooks/useDebounce";
import { getApiError } from "../lib/api-error";
import { useMessageSearch } from "../services/chat";
import { ExpandableSearch } from "../ExpandableSearch";
import { listTime } from "./chatFormat";
import { usePhoneLayout } from "./usePhoneLayout";
import { LoadError } from "../components/LoadError";
import { InfiniteListEnd } from "../components/InfiniteListEnd";

/** The text with every match of `term` marked. */
function highlight(text: string, term: string): ReactNode {
  if (!term) return text;
  const lower = text.toLowerCase();
  const needle = term.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  for (;;) {
    const at = lower.indexOf(needle, from);
    if (at < 0) break;
    parts.push(text.slice(from, at));
    parts.push(
      <mark
        key={at}
        className="rounded-sm bg-[color-mix(in_srgb,var(--accent)_30%,transparent)] px-0.5 text-(--text)"
      >
        {text.slice(at, at + needle.length)}
      </mark>,
    );
    from = at + needle.length;
  }
  parts.push(text.slice(from));
  return parts;
}

/** A window of the message around the first match, for long messages. */
function around(text: string, term: string, width = 140): string {
  const at = text.toLowerCase().indexOf(term.toLowerCase());
  if (text.length <= width || at < 0) return text;
  const start = Math.max(0, at - 40);
  return `${start > 0 ? "…" : ""}${text.slice(start, start + width)}…`;
}

/**
 * WhatsApp's "Search messages" for one chat: words anywhere in a message,
 * newest first, more as you scroll; picking one jumps to it. Uses the
 * chat's text index on the server, so it stays fast in groups with years
 * of messages.
 */
export function MessageSearchPanel({
  roomId,
  onClose,
  onJumpTo,
}: {
  roomId: string;
  onClose: () => void;
  onJumpTo: (seq: number) => void;
}) {
  const phone = usePhoneLayout();
  const [text, setText] = useState("");
  const term = useDebounce(text.trim(), 250);
  const search = useMessageSearch(roomId, term);
  const results = (search.data?.pages ?? []).flatMap((page) => page.messages);

  useEffect(() => setText(""), [roomId]);

  return (
    <aside
      aria-label="Search messages"
      className="flex h-full min-h-0 w-full flex-col bg-(--chat-panel)"
    >
      {/* The site's own search field, across the whole bar: on a phone it
          takes the place of the chat's top bar. */}
      <div
        className="flex h-16 shrink-0 items-center border-b border-solid border-(--chat-line) pr-3 pl-2"
        onKeyDown={(event) => {
          // Not Enter on the buttons beside the words.
          if (
            event.key === "Enter" &&
            event.target instanceof HTMLInputElement &&
            results[0]
          )
            onJumpTo(results[0].seq);
        }}
      >
        <ExpandableSearch
          open
          inputId="chat-message-search"
          label="Search in this chat"
          placeholder="Search messages..."
          value={text}
          onValueChange={setText}
          onOpenChange={(open) => {
            if (!open) onClose();
          }}
          shortcut={false}
          backLabel={phone ? "Back from search" : "Close search"}
          backIcon={
            phone ? (
              <ArrowLeft size={24} weight="bold" aria-hidden="true" />
            ) : (
              <X size={22} aria-hidden="true" />
            )
          }
          shellClassName="transition-[scale,opacity]! motion-reduce:transition-none! starting:scale-x-25 starting:opacity-0"
          fieldClassName="bg-(--surface-strong)!"
        >
          {null}
        </ExpandableSearch>
      </div>

      <div
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-4"
        onScroll={(event) => {
          const box = event.currentTarget;
          if (
            box.scrollHeight - box.scrollTop - box.clientHeight < 200 &&
            search.hasNextPage &&
            !search.isFetchingNextPage &&
            !search.isFetchNextPageError
          ) {
            void search.fetchNextPage();
          }
        }}
      >
        {term.length < 2 ? (
          <p className="m-0 px-6 py-10 text-center text-[0.86rem] text-(--muted)">
            Search for messages in this chat by any word in them.
          </p>
        ) : search.isError && !search.data ? (
          <LoadError
            compact
            subject="the messages"
            error={search.error}
            retrying={search.isFetching}
            onRetry={() => void search.refetch()}
          />
        ) : search.isLoading ? (
          <p className="m-0 px-6 py-10 text-center text-[0.86rem] text-(--muted)">
            Searching…
          </p>
        ) : results.length === 0 ? (
          <p className="m-0 px-6 py-10 text-center text-[0.86rem] text-(--muted)">
            No messages found for “{term}”.
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {results.map((message) => (
              <li key={message.id}>
                <button
                  type="button"
                  onClick={() => onJumpTo(message.seq)}
                  className="flex w-full cursor-pointer flex-col gap-1 rounded-xl border-0 bg-transparent px-4 py-3 text-left text-(--text) hover:bg-(--chat-hover)"
                >
                  <span className="flex items-center gap-2 text-[0.76rem] text-(--muted)">
                    <span className="min-w-0 flex-1 truncate font-semibold text-(--accent-ink)">
                      {message.sender?.name ?? "Someone"}
                    </span>
                    {listTime(message.createdAt)}
                  </span>
                  <span className="line-clamp-3 text-[0.88rem] text-(--text-secondary)">
                    {highlight(around(message.body, term), term)}
                  </span>
                </button>
              </li>
            ))}
            {search.isFetchNextPageError ? (
              <li>
                <InfiniteListEnd
                  hasNextPage={search.hasNextPage}
                  isFetchingNextPage={search.isFetchingNextPage}
                  fetchNextPage={search.fetchNextPage}
                  isFetchNextPageError
                  label="messages"
                />
              </li>
            ) : search.isFetchingNextPage ? (
              <li className="px-4 py-3 text-center text-[0.8rem] text-(--muted)">
                Loading more…
              </li>
            ) : null}
          </ul>
        )}
      </div>
    </aside>
  );
}
