import { useState } from "react";

import { useDebounce } from "../hooks/useDebounce";
import { getApiError } from "../lib/api-error";
import { useChatCandidates, useForwardChatTask } from "../services/chat";
import { teamBadge } from "../team/teamBadge";
import { ChatAvatar } from "./ChatAvatar";
import { SearchBox } from "./ChatControls";
import { ChatDialog } from "./ChatDialogs";
import { formatPersonSubline } from "./chatFormat";

/**
 * "Forward task": pick a team member and the task moves to them: it lands
 * in your chat with them and they get a push. Learners are not offered
 * (tasks are for the team); you and the current assignee are left out.
 */
export function ForwardTaskDialog({
  taskId,
  title,
  currentAssigneeId,
  viewerId,
  onClose,
  onToast,
  onDone,
}: {
  taskId: string;
  title: string;
  currentAssigneeId: string | null;
  viewerId: string | null;
  onClose: () => void;
  onToast: (message: string) => void;
  onDone?: (result: { roomId: string; seq: number }) => void;
}) {
  const [search, setSearch] = useState("");
  const term = useDebounce(search.trim(), 250);
  const candidates = useChatCandidates(term, true);
  const forward = useForwardChatTask();
  const people = [
    ...(term.length >= 2 ? (candidates.data?.results ?? []) : []),
    ...(candidates.data?.staff ?? []),
  ]
    .filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i)
    .filter((p) => p.id !== viewerId && p.id !== currentAssigneeId)
    .flatMap((p) => {
      const badge = teamBadge(p.role, p.title);
      return !badge
        ? []
        : [{ ...p, note: formatPersonSubline(p.username, badge) }];
    });

  return (
    <ChatDialog title="Forward task" onClose={onClose}>
      <p className="m-0 mb-3 line-clamp-2 text-[0.85rem] text-(--muted)">
        {title}
      </p>
      <SearchBox
        autoFocus
        value={search}
        onChange={setSearch}
        label="Search name"
        placeholder="Search team"
        onEscape={onClose}
      />
      <ul className="m-0 mt-2 flex max-h-72 list-none flex-col overflow-y-auto p-0">
        {people.map((person) => (
          <li key={person.id}>
            <button
              type="button"
              disabled={forward.isPending}
              onClick={() =>
                forward.mutate(
                  { taskId, assigneeId: person.id },
                  {
                    onSuccess: (result) => {
                      onToast(`Forwarded to ${person.name}`);
                      onDone?.(result);
                      onClose();
                    },
                    onError: (error) => onToast(getApiError(error).message),
                  },
                )
              }
              className="flex h-14 w-full cursor-pointer items-center gap-3 rounded-xl border-0 bg-transparent px-2 text-left text-(--text) hover:bg-(--chat-hover) disabled:opacity-60"
            >
              <ChatAvatar name={person.name} url={person.avatarUrl} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[0.95rem]">
                  {person.name}
                </span>
                <span className="block truncate text-[0.78rem] text-(--muted)">
                  {person.note}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {candidates.data && people.length === 0 ? (
        <p className="m-0 px-2 pt-2 text-[0.82rem] text-(--muted)">
          No team member found.
        </p>
      ) : null}
    </ChatDialog>
  );
}
