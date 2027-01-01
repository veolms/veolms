import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import {
  WORKSHOP_SEARCH_MAX,
  type MeetingNotify,
  type MeetingPerson,
} from "@veolms/contracts";
import { useId, useState } from "react";

import { ToggleSwitch } from "../components/ToggleSwitch";
import { DEFAULT_DEBOUNCE_DELAY_MS, useDebounce } from "../hooks/useDebounce";
import { useMeetingPeople } from "../services/workshops";
import { StudentAvatar } from "../students/StudentAvatar";
import { taskFieldClasses } from "../tasks/taskPageStyles";
import { WindowButtons } from "./LivePanelParts";

export type Person = Pick<MeetingPerson, "userId" | "name" | "avatarUrl"> &
  Partial<Pick<MeetingPerson, "email">>;

/**
 * People to tick, found by name or email. The switches say how they hear of
 * it: the calendar invitation comes by email, so it turns the email on too.
 */
export function PeoplePicker({
  initial = [],
  already = [],
  notify: firstNotify,
  noneLabel = "Add",
  busy = false,
  error,
  onCancel,
  onDone,
}: {
  initial?: readonly Person[];
  /** In it already: not offered again. */
  already?: readonly string[];
  /** Left out: there is nothing to choose about how they hear of it. */
  notify?: MeetingNotify;
  /** The button with nobody ticked; it works when there were some before. */
  noneLabel?: string;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onDone: (people: Person[], notify: MeetingNotify) => void;
}) {
  const [picked, setPicked] = useState<Person[]>([...initial]);
  const [notify, setNotify] = useState<MeetingNotify>(firstNotify ?? "app");
  const [query, setQuery] = useState("");
  const search = useDebounce(query.trim(), DEFAULT_DEBOUNCE_DELAY_MS);
  const results = useMeetingPeople(search);
  const isPicked = (userId: string) =>
    picked.some((person) => person.userId === userId);
  const searching = query.trim().length >= 2;
  const found = searching
    ? (results.data?.items ?? []).filter(
        (person) => !already.includes(person.userId),
      )
    : [];
  const rows: Person[] = searching ? found : picked;
  const add = (person: Person) =>
    setPicked((current) =>
      current.some(({ userId }) => userId === person.userId)
        ? current
        : [
            ...current,
            {
              userId: person.userId,
              name: person.name,
              avatarUrl: person.avatarUrl,
              email: person.email,
            },
          ],
    );
  const id = useId();

  return (
    <>
      <label className={`${taskFieldClasses} flex items-center gap-2.5`}>
        <MagnifyingGlass
          size={16}
          aria-hidden="true"
          className="shrink-0 text-(--muted)"
        />
        <input
          type="search"
          maxLength={WORKSHOP_SEARCH_MAX}
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            // Enter adds the first one found.
            if (event.key !== "Enter") return;
            event.preventDefault();
            const [first] = search === query.trim() ? found : [];
            if (!first) return;
            add(first);
            setQuery("");
          }}
          placeholder="Name or email"
          aria-label="Find people by name or email"
          autoComplete="off"
          className="native-search-clear-hidden h-10 min-w-0 flex-1 border-0 bg-transparent p-0 text-base! text-(--text) outline-none placeholder:text-(--muted) min-[781px]:text-sm!"
        />
      </label>
      <div
        role="group"
        aria-label="People"
        className="-mx-1.5 max-h-52 min-h-11 shrink-0 overflow-y-auto overscroll-contain"
      >
        {rows.map((person) => (
          <label
            key={person.userId}
            htmlFor={`${id}-${person.userId}`}
            className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-1.5 py-1 hover:bg-(--hover)"
          >
            <input
              id={`${id}-${person.userId}`}
              type="checkbox"
              checked={isPicked(person.userId)}
              onChange={() =>
                isPicked(person.userId)
                  ? setPicked((current) =>
                      current.filter((one) => one.userId !== person.userId),
                    )
                  : add(person)
              }
              className="size-4.5 shrink-0 cursor-pointer accent-(--accent)"
            />
            <StudentAvatar
              name={person.name}
              src={person.avatarUrl}
              size={28}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-(--text)">
                {person.name}
              </span>
              {person.email ? (
                <span className="block truncate text-xs text-(--muted)">
                  {person.email}
                </span>
              ) : null}
            </span>
          </label>
        ))}
        {rows.length === 0 ? (
          <p className="m-0 px-1.5 py-3 text-sm text-(--muted)" role="status">
            {!searching
              ? "Type at least two letters of a name or an email."
              : results.isError
                ? "The people could not be loaded. Try again."
                : results.isPending || search !== query.trim()
                  ? "Searching…"
                  : "Nobody found."}
          </p>
        ) : null}
      </div>
      {firstNotify ? (
        <div className="grid gap-1">
          {(
            [
              ["Add to their calendar", notify === "calendar", "calendar"],
              ["Send an email", notify !== "app", "email"],
            ] as const
          ).map(([label, on, value]) => (
            <div
              key={label}
              className="flex min-h-10 items-center justify-between gap-3 text-sm font-semibold text-(--text)"
            >
              {label}
              <ToggleSwitch
                checked={on}
                label={label}
                onChange={(next) =>
                  setNotify(
                    next ? value : value === "calendar" ? "email" : "app",
                  )
                }
              />
            </div>
          ))}
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="m-0 text-xs text-rose-500">
          {error}
        </p>
      ) : null}
      <WindowButtons
        no="Cancel"
        yes={
          busy ? "Adding…" : picked.length ? `Add ${picked.length}` : noneLabel
        }
        busy={busy}
        disabled={picked.length === 0 && initial.length === 0}
        onNo={onCancel}
        onYes={() => onDone(picked, notify)}
      />
    </>
  );
}
