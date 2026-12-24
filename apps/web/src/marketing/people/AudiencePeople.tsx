import type {
  MarketingAudience,
  MarketingAudiencePerson,
} from "@veolms/contracts";
import { UserMinusIcon as UserMinus } from "@phosphor-icons/react/UserMinus";
import { useMemo, useState } from "react";

import { FilterChips } from "../../components/FilterChips";
import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import { cn } from "../../lib/utils";
import { useMarketingAudiencePreview } from "../../services/marketing";
import { surfaceClass } from "../../workshops/workshopHelpers";
import { formatCount, type MarketingChannel } from "../marketingHelpers";
import { divideClass, dividerClass } from "../marketingUi";
import { RowsSkeleton } from "../MarketingSkeletons";
import { SearchField } from "../SearchField";
import { LEFT_OUT_WORDS } from "./peopleWords";

type Show = "everyone" | "getting" | "left_out";

/** Everyone the choices reach: who gets it, who doesn't and why. */
export function AudiencePeople({
  channel,
  audience,
  onLeaveOut,
}: {
  channel: MarketingChannel;
  /** Null while a course or a person is still to be picked. */
  audience: MarketingAudience | null;
  onLeaveOut: (person: MarketingAudiencePerson) => void;
}) {
  const [show, setShow] = useState<Show>("everyone");
  const [search, setSearch] = useState("");
  const request = useMemo(
    () => audience && { audience, show, search: search || undefined },
    [audience, show, search],
  );
  const list = useMarketingAudiencePreview(channel, request);
  const totals = audience ? list.data?.pages[0] : undefined;
  const people = audience
    ? (list.data?.pages.flatMap((page) => page.people) ?? [])
    : [];
  const leftOut =
    totals?.leftOut.reduce((sum, { count }) => sum + count, 0) ?? 0;

  return (
    <section
      aria-label="People"
      aria-busy={list.isPlaceholderData}
      className={cn(surfaceClass, "min-w-0")}
    >
      <div className="grid gap-3 p-4 sm:p-5">
        <p
          role="status"
          className="m-0 flex flex-wrap items-baseline gap-x-2 text-sm text-(--muted)"
        >
          {audience ? (
            <>
              <strong className="text-2xl leading-8 tracking-tight text-(--text)">
                {totals ? formatCount(totals.canGetIt) : "–"}
              </strong>
              {totals?.canGetIt === 1 ? "person gets it" : "people get it"}
            </>
          ) : (
            "Choose who gets it."
          )}
        </p>
        {totals?.leftOut.length ? (
          <ul className="m-0 grid list-none gap-1 p-0 text-[13px] text-(--muted)">
            {totals.leftOut.map(({ reason, count }) => (
              <li key={reason} className="flex justify-between gap-3">
                <span>{LEFT_OUT_WORDS[reason]}</span>
                <span className="font-semibold text-(--text)">
                  {formatCount(count)}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <SearchField
          label="Search people"
          value={search}
          onSearch={setSearch}
        />
        <FilterChips<Show>
          ariaLabel="Show"
          value={show}
          onChange={setShow}
          items={[
            { id: "everyone", label: "Everyone" },
            { id: "getting", label: "Get it" },
            {
              id: "left_out",
              label: leftOut ? `Don’t ${formatCount(leftOut)}` : "Don’t",
            },
          ]}
        />
      </div>
      <ul
        aria-label="People"
        className={cn(
          "m-0 max-h-[56dvh] list-none overflow-y-auto overscroll-contain border-t p-0",
          dividerClass,
          divideClass,
          list.isPlaceholderData && "opacity-60",
        )}
      >
        {people.map((person) => (
          <li
            key={person.personId ?? person.userId}
            className="flex items-center gap-2 py-2 pr-2 pl-4 sm:pl-5"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-semibold text-(--text)">
                {person.name || person.contact || "No name"}
              </span>
              <span className="block truncate text-xs text-(--muted)">
                {person.contact}
              </span>
              {person.leftOut ? (
                <span className="block text-xs text-amber-600">
                  {LEFT_OUT_WORDS[person.leftOut]}
                </span>
              ) : null}
            </span>
            {person.leftOut ? null : (
              <button
                type="button"
                onClick={() => onLeaveOut(person)}
                aria-label={`Leave out ${person.name || person.contact}`}
                title="Leave out"
                className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg border-none bg-transparent text-(--muted) hover:bg-rose-500/10 hover:text-rose-500 focus-visible:outline-2 focus-visible:outline-(--accent)"
              >
                <UserMinus size={16} />
              </button>
            )}
          </li>
        ))}
        {list.hasNextPage && audience ? (
          <li>
            <InfiniteListEnd
              hasNextPage
              isFetchingNextPage={list.isFetchingNextPage}
              fetchNextPage={list.fetchNextPage}
              label="people"
              loading={
                <RowsSkeleton
                  label="Loading more people"
                  rows={2}
                  rowClassName="px-4 py-2.5"
                />
              }
            />
          </li>
        ) : audience && list.isPending ? (
          <li>
            <RowsSkeleton label="Loading people" rowClassName="px-4 py-2.5" />
          </li>
        ) : people.length === 0 ? (
          <li className="px-4 py-8 text-center text-[13px] text-(--muted)">
            {!audience
              ? "They show here."
              : list.isError
                ? "The people couldn’t load."
                : "Nobody here."}
          </li>
        ) : null}
      </ul>
    </section>
  );
}
