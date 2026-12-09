import type {
  WorkshopAdminListResponse,
  WorkshopAdminTab,
} from "@veolms/contracts";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { XIcon as X } from "@phosphor-icons/react/X";
import {
  SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS,
  SearchShortcutHint,
} from "../searchShortcut";
import { SegmentTabs } from "./LivePageParts";
import { inputClass } from "./workshopHelpers";

export const WORKSHOPS_SEARCH_INPUT_ID = "workshops-search-input";

const TAB_LABELS: Record<WorkshopAdminTab, string> = {
  upcoming: "Upcoming",
  past: "Past",
  drafts: "Drafts",
  cancelled: "Cancelled",
  meetings: "Meetings",
};

export function WorkshopsAdminTabs({
  activeTab,
  onTabChange,
  counts,
  searchQuery,
  onSearchChange,
  tabIds,
}: {
  activeTab: WorkshopAdminTab;
  onTabChange: (tab: WorkshopAdminTab) => void;
  counts: WorkshopAdminListResponse["counts"] | undefined;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  /** The tabs to offer; all of them when unset. */
  tabIds?: readonly WorkshopAdminTab[];
}) {
  const tabs = (tabIds ?? (Object.keys(TAB_LABELS) as WorkshopAdminTab[])).map(
    (id) => ({ id, label: TAB_LABELS[id], count: counts?.[id] }),
  );

  return (
    <div className="mt-4 flex flex-col gap-3 px-3 pb-3 sm:flex-row sm:items-center sm:justify-between sm:px-7 sm:pb-5">
      {tabs.length > 1 ? (
        <SegmentTabs
          label="Workshop status"
          tabs={tabs}
          value={activeTab}
          onChange={onTabChange}
        />
      ) : (
        <span />
      )}

      <label className="relative flex min-w-0 items-center sm:w-72">
        <MagnifyingGlass
          size={16}
          className="pointer-events-none absolute left-3 text-(--muted)"
        />
        <input
          id={WORKSHOPS_SEARCH_INPUT_ID}
          type="search"
          value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="Search"
          aria-label="Search workshops"
          aria-keyshortcuts={SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS}
          data-search-shortcut-target=""
          className={`${inputClass} w-full pl-9! pr-16!`}
        />
        <span className="pointer-events-none absolute right-3 flex items-center gap-1.5">
          {searchQuery ? null : <SearchShortcutHint />}
        </span>
        {searchQuery ? (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            aria-label="Clear search"
            className="absolute right-2.5 flex size-6 items-center justify-center rounded-md text-(--muted) hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] hover:text-(--text) cursor-pointer"
          >
            <X size={14} weight="bold" />
          </button>
        ) : null}
      </label>
    </div>
  );
}
