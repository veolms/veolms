import { ChatsCircleIcon as ChatsCircle } from "@phosphor-icons/react/ChatsCircle";
import type {
  VeoConversationsQuery,
  VeoConversationSummary,
} from "@veolms/contracts";
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";

import { ChatAvatar } from "../../chat/ChatAvatar";
import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import { PageHeading } from "../../components/PageHeading";
import { TimeAgo } from "../../components/TimeAgo";
import { useDebounceValue } from "../../hooks/useDebounce";
import { cn } from "../../lib/utils";
import { useVeoConversations } from "../../services/veo-agent";
import { SearchField } from "../../team/TeamBits";
import { ThemedSelect, type ThemedSelectOption } from "../../ThemedSelect";
import { VeoConversationView } from "./VeoConversationView";

type State = NonNullable<VeoConversationsQuery["state"]>;
const STATES: readonly ThemedSelectOption<State>[] = [
  ["all", "All chats"],
  ["taken", "Taken over"],
  ["mine", "Taken over by me"],
];
const panel =
  "rounded-2xl bg-(--card-surface) shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_5%,transparent)]";

/**
 * /support-inbox/veo: learners' chats with Veo, for admins and support
 * managers. On a phone the list and the chat take turns.
 */
export function VeoConversationsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const openId = params.get("chat");
  const [search, setSearch] = useState("");
  const [state, setState] = useState<State>("all");
  const [q] = useDebounceValue(search.trim(), 300);
  const list = useVeoConversations({ state, ...(q ? { q } : {}) });
  const chats = list.data?.pages.flatMap((page) => page.conversations) ?? [];
  const select = (roomId: string | null) => {
    const next = new URLSearchParams(params);
    if (roomId) next.set("chat", roomId);
    else next.delete("chat");
    setParams(next, { replace: Boolean(openId) && roomId !== null });
  };

  return (
    <main
      className="mx-auto flex w-full max-w-[1400px] min-w-0 flex-col gap-4"
      aria-labelledby="veo-conversations-title"
    >
      <div className={cn(openId && "max-lg:hidden")}>
        <PageHeading
          id="veo-conversations-title"
          title="Veo chats"
          description="What learners write to Veo. Take a chat over to answer yourself: Veo stays quiet until you hand it back."
          onNavigateBack={() => void navigate("/support-inbox")}
        />
      </div>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
        <section
          aria-label="Chats"
          className={cn("min-w-0", openId && "max-lg:hidden")}
        >
          <div className="mb-3 flex flex-wrap gap-2.5">
            <SearchField
              value={search}
              onChange={setSearch}
              label="Search chats"
              placeholder="Name or words"
              className="min-w-44 flex-1"
            />
            <ThemedSelect<State>
              id="veo-conversations-state"
              ariaLabel="Which chats"
              triggerClassName="min-h-11! rounded-xl! border! border-(--border)! bg-(--card-surface)! px-3.5! text-sm! hover:bg-(--hover)!"
              value={state}
              options={STATES}
              onValueChange={setState}
            />
          </div>
          <div
            className={cn(
              panel,
              "overflow-clip lg:max-h-[72dvh] lg:overflow-y-auto",
            )}
          >
            {list.isPending ? (
              <p role="status" className="m-0 p-5 text-sm text-(--muted)">
                Loading chats…
              </p>
            ) : list.error && chats.length === 0 ? (
              <p role="alert" className="m-0 p-5 text-sm text-(--muted)">
                {list.error.message}{" "}
                <button
                  type="button"
                  onClick={() => void list.refetch()}
                  className="font-semibold text-(--accent-ink,var(--accent)) hover:underline"
                >
                  Try again
                </button>
              </p>
            ) : chats.length === 0 ? (
              <p className="m-0 p-5 text-sm text-(--muted)">
                {q || state !== "all"
                  ? "No chat matches."
                  : "No chats yet. A chat shows up here once its learner has seen the notice that the team can read it."}
              </p>
            ) : (
              <ul className="m-0 list-none p-0">
                {chats.map((chat) => (
                  <ChatRow
                    key={chat.roomId}
                    chat={chat}
                    open={chat.roomId === openId}
                    onOpen={select}
                  />
                ))}
              </ul>
            )}
            <InfiniteListEnd
              hasNextPage={list.hasNextPage}
              isFetchingNextPage={list.isFetchingNextPage}
              isFetchNextPageError={list.isFetchNextPageError}
              fetchNextPage={() => list.fetchNextPage()}
              label="chats"
            />
          </div>
        </section>
        <section
          aria-label="Chat"
          className={cn("min-w-0", panel, !openId && "max-lg:hidden")}
        >
          {openId ? (
            <VeoConversationView
              key={openId}
              roomId={openId}
              onClose={() => select(null)}
            />
          ) : (
            <div className="flex flex-col items-center gap-2 px-5 py-16 text-center text-sm text-(--muted)">
              <ChatsCircle size={36} weight="duotone" aria-hidden="true" />
              Choose a chat to read it.
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

const SAID_BY = { person: "", veo: "Veo: ", team: "Team: " } as const;

function ChatRow({
  chat,
  open,
  onOpen,
}: {
  chat: VeoConversationSummary;
  open: boolean;
  onOpen: (roomId: string) => void;
}) {
  return (
    <li className="border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] first:border-t-0">
      <button
        type="button"
        aria-current={open || undefined}
        onClick={() => onOpen(chat.roomId)}
        className={cn(
          "grid w-full cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-center gap-3 px-4 py-3 text-left hover:bg-(--hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)",
          open && "bg-(--hover)",
        )}
      >
        <ChatAvatar name={chat.person.name} url={chat.person.avatarUrl} />
        <span className="min-w-0">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate font-semibold text-(--text)">
              {chat.person.name}
            </span>
            <span className="shrink-0 text-xs text-(--muted)">
              <TimeAgo value={chat.last.at} />
            </span>
          </span>
          <span className="block truncate text-sm text-(--muted)">
            {SAID_BY[chat.last.from]}
            {chat.last.text || "A file"}
          </span>
          {chat.takenOver ? (
            <span className="mt-1 inline-block rounded-full bg-(--accent)/12 px-2 py-0.5 text-xs font-semibold text-(--accent-ink,var(--accent))">
              {chat.takenOver.mine
                ? "You are answering"
                : `${chat.takenOver.name ?? "The team"} is answering`}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}
