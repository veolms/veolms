import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import {
  SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS,
  SearchShortcutHint,
} from "../searchShortcut";

/**
 * The hub's class for the variants below: `usePinnedDiscussionSearch` puts
 * `data-search-pinned` on it while the search is in the tabs' row.
 */
export const discussionSearchScopeClasses =
  "group/hub [--pinned-search-width:clamp(148px,38%,420px)]";

/**
 * The tabs while the search is over the end of their row: room to scroll the
 * last one out from under it, and a focused one never stops behind it.
 */
export const discussionTabsBesideSearchClasses =
  "group-data-[search-pinned]/hub:pr-[calc(var(--pinned-search-width)+var(--application-page-inline-gutter,0px)+24px)]! group-data-[search-pinned]/hub:scroll-pr-[calc(var(--pinned-search-width)+var(--application-page-inline-gutter,0px)+24px)]";

// One field for the header and the tabs' row: it is sticky, so it rides up
// with the page and comes to rest beside the tabs, keeping its focus, caret
// and text. Its box in the page never changes size (only what is drawn in it
// does), so pinning it moves nothing else.
//
// Wide: drawn over the header's end, beside the title (the negative margin
// and the 8px cancel its own height). Phone: on the line under the title.
const STICKY_BOX =
  "pointer-events-none sticky top-(--page-tabs-sticky-top,0px) z-27 mt-3.5 flex h-11.5 justify-end min-[781px]:-mt-13.5 min-[781px]:mb-2";

// What is drawn: over the tabs it brings the page's own background, faded at
// its start and running through the page's side gutter, so that tabs
// scrolling sideways disappear under it.
const FIELD_PLATE = [
  "pointer-events-auto relative flex h-full w-full items-center transition-[width,height] duration-220 ease-[cubic-bezier(0.16,1,0.3,1)]",
  "min-[781px]:w-[max(160px,min(420px,calc(100%-258px)))]",
  "group-data-[search-pinned]/hub:w-(--pinned-search-width) group-data-[search-pinned]/hub:bg-(--card-ground,var(--main-surface)) group-data-[search-pinned]/hub:max-sm:h-10.75",
  // Room to type: up to the whole row on a phone.
  "group-data-[search-pinned]/hub:focus-within:w-[min(100%,420px)]",
  "before:pointer-events-none before:absolute before:inset-y-0 before:right-full before:hidden before:w-6 before:bg-linear-to-l before:from-(--card-ground,var(--main-surface)) before:to-transparent group-data-[search-pinned]/hub:before:block",
  "after:pointer-events-none after:absolute after:inset-y-0 after:left-full after:hidden after:w-(--application-page-inline-gutter,0px) after:bg-(--card-ground,var(--main-surface)) group-data-[search-pinned]/hub:after:block",
].join(" ");

interface DiscussionSearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}

export function DiscussionSearchField({
  value,
  onChange,
  placeholder,
}: DiscussionSearchFieldProps) {
  return (
    <div className={STICKY_BOX}>
      <div className={FIELD_PLATE}>
        <label className="discussion-hub__search min-h-11.5! w-full transition-[min-height] duration-220 ease-[cubic-bezier(0.16,1,0.3,1)] group-data-[search-pinned]/hub:min-h-9!">
          <MagnifyingGlass size={19} className="shrink-0" aria-hidden="true" />
          <span className="sr-only">Search discussions</span>
          <input
            id="workspace-discussions-search-input"
            className="text-ellipsis"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
            data-search-shortcut-target
            aria-keyshortcuts={SEARCH_SHORTCUT_ARIA_KEYSHORTCUTS}
          />
          <SearchShortcutHint className="group-data-[search-pinned]/hub:max-lg:hidden" />
        </label>
      </div>
    </div>
  );
}
