import { FilterChips } from "../../components/FilterChips";
import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import { cn } from "../../lib/utils";
import { surfaceClass } from "../../workshops/workshopHelpers";
import { formatWhen } from "../marketingHelpers";
import {
  CardHeader,
  LoadFailed,
  StatusChip,
  divideClass,
  type ChipTone,
} from "../marketingUi";
import { MoreRowsSkeleton, RowsSkeleton } from "../MarketingSkeletons";
import { SearchField } from "../SearchField";

/** Someone a campaign went to, whichever way. */
export interface SentPerson {
  id: string;
  name: string;
  contact: string;
  status: readonly [word: string, tone: ChipTone];
  /** When that was. */
  at: string | null;
  /** What else they did: "Clicked", "Replied". */
  did: readonly string[];
  /** Why they did not get it. */
  reason: string | null;
}

/** Everyone a campaign goes to: search, filter, and what each one did. */
export function SentPeople<Filter extends string>({
  people,
  query,
  filters,
  filter,
  onFilter,
  search,
  onSearch,
}: {
  people: readonly SentPerson[];
  query: {
    isPending: boolean;
    isError: boolean;
    isPlaceholderData: boolean;
    refetch: () => unknown;
    hasNextPage: boolean;
    isFetchingNextPage: boolean;
    fetchNextPage: () => unknown;
  };
  filters: readonly { id: Filter; label: string }[];
  filter: Filter;
  onFilter: (filter: Filter) => void;
  search: string;
  onSearch: (search: string) => void;
}) {
  return (
    <section
      aria-label="People"
      aria-busy={query.isPlaceholderData}
      className={cn(surfaceClass, "min-w-0")}
    >
      <CardHeader title="People" />
      <div className="grid gap-3 px-4 py-3 sm:px-7">
        <SearchField label="Search people" value={search} onSearch={onSearch} />
        <FilterChips
          ariaLabel="Show"
          value={filter}
          onChange={onFilter}
          items={filters}
        />
      </div>
      {query.isPending ? (
        <RowsSkeleton label="Loading people" />
      ) : query.isError ? (
        <LoadFailed
          text="The people couldn’t load."
          onRetry={() => void query.refetch()}
        />
      ) : people.length === 0 ? (
        <p className="m-0 px-4 py-8 text-center text-[13px] text-(--muted)">
          {search ? "Nothing matches." : "Nobody here."}
        </p>
      ) : (
        <>
          <ul className={`m-0 list-none p-0 ${divideClass}`}>
            {people.map((person) => (
              <li
                key={person.id}
                className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 px-4 py-3 sm:px-7"
              >
                <div className="min-w-0">
                  <p className="m-0 text-sm font-semibold break-words text-(--text)">
                    {person.name || person.contact}
                  </p>
                  <p className="m-0 text-xs break-words text-(--muted)">
                    {[
                      person.contact,
                      person.at ? formatWhen(person.at) : null,
                      ...person.did,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {person.reason ? (
                    <p className="m-0 mt-0.5 text-xs break-words text-rose-500">
                      {person.reason}
                    </p>
                  ) : null}
                </div>
                <StatusChip tone={person.status[1]}>
                  {person.status[0]}
                </StatusChip>
              </li>
            ))}
          </ul>
          <InfiniteListEnd
            hasNextPage={query.hasNextPage}
            isFetchingNextPage={query.isFetchingNextPage}
            fetchNextPage={query.fetchNextPage}
            label="people"
            loading={<MoreRowsSkeleton label="Loading more people" />}
          />
        </>
      )}
    </section>
  );
}
