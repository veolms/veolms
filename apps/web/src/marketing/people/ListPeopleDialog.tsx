import type { MarketingList } from "@veolms/contracts";
import { UsersThreeIcon as People } from "@phosphor-icons/react/UsersThree";
import { XIcon as X } from "@phosphor-icons/react/X";
import { useState } from "react";

import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import { getApiError } from "../../lib/api-error";
import {
  usePeopleOfList,
  useRemovePersonFromList,
} from "../../services/marketing";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import { cn } from "../../lib/utils";
import { divideClass, dividerClass } from "../marketingUi";
import { RowsSkeleton } from "../MarketingSkeletons";
import { SearchField } from "../SearchField";
import { peopleCount } from "./peopleWords";

/** Who is in a list, with a search and a way to take one off. */
export function ListPeopleDialog({
  list,
  onClose,
}: {
  list: MarketingList;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const query = usePeopleOfList(list.id, search);
  const remove = useRemovePersonFromList();
  const people = query.data?.pages.flatMap((page) => page.people) ?? [];
  return (
    <ConfirmActionModal
      id="list-people"
      size="wide"
      isOpen
      cancelOnly
      onClose={onClose}
      onConfirm={onClose}
      icon={People}
      title={list.name}
      description={peopleCount(list.people)}
      cancelLabel="Done"
      confirmLabel="Done"
      pendingLabel=""
    >
      <SearchField label="Search people" value={search} onSearch={setSearch} />
      {remove.error ? (
        <p role="alert" className="m-0 text-[13px] text-rose-500">
          {getApiError(remove.error).message}
        </p>
      ) : null}
      <ul
        aria-label="People"
        className={cn(
          "m-0 max-h-[50dvh] list-none overflow-y-auto overscroll-contain rounded-xl border p-0",
          dividerClass,
          divideClass,
        )}
      >
        {people.map((person) => (
          <li key={person.id} className="flex items-center gap-3 px-3 py-2">
            <span className="min-w-0 flex-1 text-[13px]">
              <span className="block truncate font-semibold text-(--text)">
                {person.name || person.email || person.phoneNo}
              </span>
              <span className="block truncate text-xs text-(--muted)">
                {[person.email, person.phoneNo].filter(Boolean).join(" · ")}
              </span>
            </span>
            <button
              type="button"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate({ id: list.id, personId: person.id })
              }
              aria-label={`Take ${person.name || person.email || person.phoneNo} off the list`}
              title="Take off the list"
              className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg border-none bg-transparent text-(--muted) hover:bg-rose-500/10 hover:text-rose-500 disabled:opacity-50"
            >
              <X size={15} />
            </button>
          </li>
        ))}
        {query.hasNextPage ? (
          <li>
            <InfiniteListEnd
              hasNextPage
              isFetchingNextPage={query.isFetchingNextPage}
              fetchNextPage={query.fetchNextPage}
              label="people"
              loading={
                <RowsSkeleton
                  label="Loading more people"
                  rows={2}
                  rowClassName="px-3 py-2"
                />
              }
            />
          </li>
        ) : query.isPending ? (
          <li>
            <RowsSkeleton label="Loading people" rowClassName="px-3 py-2" />
          </li>
        ) : people.length === 0 ? (
          <li className="px-3 py-8 text-center text-[13px] text-(--muted)">
            {query.isError ? "The people couldn’t load." : "Nobody here."}
          </li>
        ) : null}
      </ul>
    </ConfirmActionModal>
  );
}
