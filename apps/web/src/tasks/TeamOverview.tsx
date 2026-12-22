import type { TaskStatsResponse } from "@veolms/contracts";

import { ElevatedCard } from "../components/ElevatedCard";
import { AssigneeAvatar } from "../support/inbox/supportQueueCatalog";
import { TASK_OVERDUE_TONE } from "./taskCatalog";

/**
 * Who has what: every person with open tasks, how many, and how many are
 * late or stuck. Choosing one lists their tasks.
 */
export function TeamOverview({
  people,
  selectedId,
  onSelect,
}: {
  people: NonNullable<TaskStatsResponse["people"]>;
  selectedId: string | null;
  onSelect: (personId: string | null) => void;
}) {
  if (people.length === 0) return null;
  return (
    <section aria-label="Who has what" className="flex flex-col gap-2">
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-2.5 p-0">
        {people.map(({ person, todo, doing, review, overdue, stuck }) => {
          const selected = selectedId === person.id;
          return (
            <li key={person.id}>
              <ElevatedCard
                as="button"
                type="button"
                aria-pressed={selected}
                onClick={() => onSelect(selected ? null : person.id)}
                className="flex w-full items-center gap-3 px-3.5 py-3 text-left ring-(--accent) transition-[background-color,box-shadow] ring-inset hover:bg-(--card-surface-hover) aria-pressed:ring-2"
              >
                <AssigneeAvatar person={person} size={34} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-(--text)">
                    {person.name}
                  </span>
                  <span className="mt-0.5 flex flex-wrap gap-x-2.5 text-xs text-(--muted)">
                    <span>{todo} to do</span>
                    <span>{doing} doing</span>
                    {review > 0 ? <span>{review} in review</span> : null}
                  </span>
                  {overdue > 0 || stuck > 0 ? (
                    <span className="mt-0.5 flex flex-wrap gap-x-2.5 text-xs font-semibold">
                      {overdue > 0 ? (
                        <span className={TASK_OVERDUE_TONE}>
                          {overdue} overdue
                        </span>
                      ) : null}
                      {stuck > 0 ? (
                        <span className="text-amber-600 [:root[data-theme=dark]_&]:text-amber-300">
                          {stuck} stuck
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                </span>
              </ElevatedCard>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
