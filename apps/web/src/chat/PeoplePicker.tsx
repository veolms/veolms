import { useBrand } from "../store/academyBrand";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { XIcon as X } from "@phosphor-icons/react/X";
import { useState } from "react";

import { LoadError } from "../components/LoadError";
import { useDebounce } from "../hooks/useDebounce";
import { useChatCandidates } from "../services/chat";
import { teamBadge } from "../team/teamBadge";
import { ChatAvatar } from "./ChatAvatar";
import { SearchBox } from "./ChatControls";
import { formatPersonSubline } from "./chatFormat";
import { ChatListSkeleton } from "./ChatSkeletons";

export type GroupPerson = {
  id: string;
  name: string;
  avatarUrl: string | null;
  /** Not on the team: tasks cannot work in a group that has them. */
  learner: boolean;
};

/** The "Tasks turn off" note, shown when any picked person is a learner. */
export const LEARNER_TASKS_NOTE =
  "Tasks turn off in a group that has learners.";

/** Search people, pick them as chips: shared by New group and Add people. */
export function PeoplePicker({
  picked,
  onToggle,
  hideIds,
  onEscape,
}: {
  picked: GroupPerson[];
  onToggle: (person: GroupPerson) => void;
  /** People already in the group. */
  hideIds?: ReadonlySet<string>;
  onEscape: () => void;
}) {
  useBrand();
  const [search, setSearch] = useState("");
  const term = useDebounce(search.trim(), 250);
  const candidates = useChatCandidates(term, true);
  const people: Array<GroupPerson & { note: string }> = [
    ...(term.length >= 2 ? (candidates.data?.results ?? []) : []),
    ...(candidates.data?.staff ?? []),
  ]
    // A teacher can be in both lists; show each person once.
    .filter((p, i, all) => all.findIndex((x) => x.id === p.id) === i)
    .filter((p) => !hideIds?.has(p.id))
    .map((p) => {
      const badge = teamBadge(p.role, p.title);
      return {
        id: p.id,
        name: p.name,
        avatarUrl: p.avatarUrl,
        learner: badge === null,
        note: formatPersonSubline(p.username, badge ?? "Learner"),
      };
    });
  return (
    <>
      {picked.length > 0 ? (
        <ul className="m-0 flex max-h-28 shrink-0 list-none flex-wrap gap-1.5 overflow-y-auto px-3 pb-2">
          {picked.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => onToggle(p)}
                aria-label={`Remove ${p.name}`}
                className="flex h-8 max-w-48 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-(--chat-input) pr-2 pl-3 text-[0.82rem] text-(--text) hover:bg-(--chat-hover)"
              >
                <span className="truncate">{p.name}</span>
                <X size={14} className="shrink-0" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <SearchBox
        autoFocus
        value={search}
        onChange={setSearch}
        label="Search name"
        placeholder="Search name"
        onEscape={onEscape}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {candidates.isLoading ? <ChatListSkeleton /> : null}
        {candidates.isError && !candidates.data ? (
          <LoadError
            compact
            subject="people"
            error={candidates.error}
            onRetry={() => void candidates.refetch()}
          />
        ) : null}
        <ul className="m-0 list-none p-0">
          {people.map((p) => {
            const on = picked.some((x) => x.id === p.id);
            return (
              <li key={p.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    onToggle({
                      id: p.id,
                      name: p.name,
                      avatarUrl: p.avatarUrl,
                      learner: p.learner,
                    })
                  }
                  className="flex h-16 w-full cursor-pointer items-center gap-3 rounded-xl border-0 bg-transparent px-3 text-left text-(--text) hover:bg-(--chat-hover)"
                >
                  <ChatAvatar name={p.name} url={p.avatarUrl} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.98rem]">
                      {p.name}
                    </span>
                    <span className="block truncate text-[0.8rem] text-(--muted)">
                      {p.note}
                    </span>
                  </span>
                  {on ? (
                    <Check
                      size={20}
                      weight="bold"
                      className="shrink-0 text-(--accent-ink,var(--accent))"
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
        {candidates.data && people.length === 0 ? (
          <p className="m-0 px-4 pt-1 pb-2 text-[0.8rem] text-(--muted)">
            Type a name, @username, mobile number or email to find people.
          </p>
        ) : null}
      </div>
    </>
  );
}

/** Picked people list state shared by both panels. */
export function usePickedPeople() {
  const [picked, setPicked] = useState<GroupPerson[]>([]);
  const toggle = (p: GroupPerson) =>
    setPicked((list) =>
      list.some((x) => x.id === p.id)
        ? list.filter((x) => x.id !== p.id)
        : [...list, p],
    );
  return { picked, toggle };
}
