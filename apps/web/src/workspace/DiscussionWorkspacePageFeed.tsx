import {
  startTransition,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  getApplicationScrollElement,
  readApplicationScrollPosition,
} from "../shell/applicationScroll";
import type { DiscussionWorkspaceCard } from "./discussions-workspace.adapter";

/** A row's key: its kind and id (a comment and a note may share an id). */
export function getDiscussionWorkspaceItemKey(
  card: DiscussionWorkspaceCard,
): string {
  return `${card.itemType}:${card.id}`;
}

interface DiscussionWorkspacePageFeedProps {
  cards: readonly DiscussionWorkspaceCard[];
  renderCard: (card: DiscussionWorkspaceCard) => ReactNode;
  /** The row kept on screen (the discussion open beside the list). */
  focusKey?: string | null;
  /** A discussion is open, or about to be from the address: its row can be
   * any of them and has to be there at once. */
  hasOpenItem: boolean;
}

/** No row is lower than this. */
const ROW_MIN_HEIGHT = 160;
/** Such a list may be returned to at its old place, which has to exist. */
let anyListLeftScrolled = false;

/**
 * The rows on screen first and the others right after the first picture: on a
 * phone, building all of them held the change to this page for half a second.
 */
function useRowsOnScreenFirst(
  cards: readonly DiscussionWorkspaceCard[],
  allAtOnce: boolean,
) {
  const [first] = useState(() => ({
    cards,
    count:
      allAtOnce || anyListLeftScrolled
        ? Infinity
        : Math.ceil(window.innerHeight / ROW_MIN_HEIGHT),
  }));
  const [all, setAll] = useState(first.count >= cards.length);
  const [inTwoSteps] = useState(!all);
  useEffect(() => {
    if (all) return undefined;
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => startTransition(() => setAll(true)));
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [all]);
  useLayoutEffect(
    () => () => {
      if (readApplicationScrollPosition().top > 0) anyListLeftScrolled = true;
    },
    [],
  );
  return {
    rows: all ? cards : cards.slice(0, first.count),
    /** The list is a live region: the rest of the same list is no news. */
    quiet: inTwoSteps && all && cards === first.cards,
  };
}

/**
 * One numbered page of the Discussions list (at most 100 cards), drawn as
 * an ordinary list. A virtual list placed its rows from estimated heights,
 * so after a page or page-size change, or a fast scroll, rows overlapped or
 * left blank gaps until they were measured; a page this short needs none
 * of that. No `content-visibility` on the rows either: it clips what a
 * card draws outside its own box, and the selected and hovered card reaches
 * through the page gutter to the panel edges (with its accent line there).
 */
export function DiscussionWorkspacePageFeed({
  cards,
  renderCard,
  focusKey,
  hasOpenItem,
}: DiscussionWorkspacePageFeedProps) {
  const feedRef = useRef<HTMLDivElement>(null);
  useKeepFocusedRowInView(feedRef, focusKey);
  const { rows, quiet } = useRowsOnScreenFirst(cards, hasOpenItem);

  return (
    <div
      ref={feedRef}
      data-discussion-workspace-page-feed
      data-discussion-entry-count={cards.length}
      aria-live={quiet ? "off" : undefined}
      className="w-full"
    >
      {rows.map((card) => {
        const itemKey = getDiscussionWorkspaceItemKey(card);
        return (
          <div
            key={itemKey}
            data-discussion-workspace-row
            data-item-key={itemKey}
          >
            {renderCard(card)}
          </div>
        );
      })}
    </div>
  );
}

/**
 * When the open discussion changes (stepping to the next one beside the
 * list), its row is brought into view unless it is already fully visible
 * below the sticky header.
 */
function useKeepFocusedRowInView(
  feedRef: RefObject<HTMLDivElement | null>,
  focusKey: string | null | undefined,
) {
  const lastFocusKey = useRef<string | null | undefined>(null);
  useEffect(() => {
    if (!focusKey) {
      lastFocusKey.current = null;
      return;
    }
    if (focusKey === lastFocusKey.current) return;
    lastFocusKey.current = focusKey;
    const row = [
      ...(feedRef.current?.querySelectorAll<HTMLElement>(
        "[data-discussion-workspace-row]",
      ) ?? []),
    ].find((element) => element.dataset["itemKey"] === focusKey);
    if (!row) return;
    const rect = row.getBoundingClientRect();
    const scroller = getApplicationScrollElement()?.getBoundingClientRect() ?? {
      top: 0,
      bottom: window.innerHeight,
    };
    const sticky = feedRef.current
      ?.closest(".discussion-hub")
      ?.querySelector(".discussion-hub__sticky-region")
      ?.getBoundingClientRect();
    const top = Math.max(scroller.top, sticky?.bottom ?? scroller.top);
    if (rect.top >= top && rect.bottom <= scroller.bottom) return;
    row.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [feedRef, focusKey]);
}
