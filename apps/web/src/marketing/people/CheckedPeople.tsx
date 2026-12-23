import type {
  CheckMarketingPeopleResponse,
  MarketingPersonInput,
} from "@veolms/contracts";
import { useMemo, useState } from "react";

import { FilterChips } from "../../components/FilterChips";
import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import { cn } from "../../lib/utils";
import { formatCount } from "../marketingHelpers";
import { divideClass, dividerClass } from "../marketingUi";
import { ROW_NOTE_WORDS } from "./peopleWords";

type Show = "all" | "ready" | "not_added" | "notes";
const PAGE = 50;

/** Each person about to be added, and what is wrong with some. */
export function CheckedPeople({
  people,
  check,
  isChecking,
}: {
  people: readonly MarketingPersonInput[];
  check: CheckMarketingPeopleResponse | undefined;
  isChecking: boolean;
}) {
  const [show, setShow] = useState<Show>("all");
  const [shown, setShown] = useState(PAGE);
  const found = useMemo(
    () => new Map(check?.rows.map((row) => [row.index, row])),
    [check],
  );
  const rows = useMemo(
    () =>
      people
        .map((person, index) => ({ person, index, note: found.get(index) }))
        .filter(({ note }) =>
          show === "ready"
            ? note?.ready !== false
            : show === "not_added"
              ? note?.ready === false
              : show === "notes"
                ? note?.ready
                : true,
        ),
    [people, found, show],
  );
  const notAdded = check ? people.length - check.ready : 0;
  const noted = check?.rows.filter((row) => row.ready).length ?? 0;
  return (
    <section
      aria-label="People to add"
      aria-busy={isChecking}
      className={cn("min-w-0 rounded-xl border", dividerClass)}
    >
      <FilterChips<Show>
        ariaLabel="Show"
        className="p-3"
        value={show}
        onChange={(next) => {
          setShow(next);
          setShown(PAGE);
        }}
        items={[
          { id: "all", label: `All ${formatCount(people.length)}` },
          {
            id: "ready",
            label: check ? `Ready ${formatCount(check.ready)}` : "Ready",
          },
          { id: "not_added", label: `Not added ${formatCount(notAdded)}` },
          { id: "notes", label: `To check ${formatCount(noted)}` },
        ]}
      />
      <ul
        className={cn(
          "m-0 max-h-64 list-none overflow-y-auto overscroll-contain border-t p-0",
          dividerClass,
          divideClass,
        )}
      >
        {rows.slice(0, shown).map(({ person, index, note }) => (
          <li
            key={index}
            className="grid gap-x-4 gap-y-0.5 px-3 py-2 text-[13px] sm:grid-cols-[repeat(3,minmax(0,1fr))]"
          >
            <span className="truncate font-semibold text-(--text)">
              {person.name || "No name"}
            </span>
            <span className="truncate text-(--muted)">{person.email}</span>
            <span className="truncate text-(--muted)">{person.phone}</span>
            {note ? (
              <span
                className={cn(
                  "text-xs sm:col-span-3",
                  note.ready ? "text-amber-600" : "text-rose-500",
                )}
              >
                {note.ready ? "" : "Not added: "}
                {note.notes.map((key) => ROW_NOTE_WORDS[key]).join(" · ")}
              </span>
            ) : null}
          </li>
        ))}
        {rows.length > shown ? (
          <li>
            <InfiniteListEnd
              hasNextPage
              isFetchingNextPage={false}
              fetchNextPage={() => setShown((count) => count + PAGE)}
              label="people"
            />
          </li>
        ) : rows.length === 0 ? (
          <li className="px-3 py-6 text-center text-[13px] text-(--muted)">
            Nobody here.
          </li>
        ) : null}
      </ul>
    </section>
  );
}
