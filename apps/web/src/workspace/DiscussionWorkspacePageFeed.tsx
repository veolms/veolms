import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { getApplicationScrollElement } from "../shell/applicationScroll";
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
}

/**
 * One numbered page of the Discussions list (at most 100 cards), drawn as
 * an ordinary list. A virtual list placed its rows from estimated heights,
 * so after a page or page-size change, or a fast scroll, rows overlapped or
 * left blank gaps until they were measured; a page this short needs none
 * of that. Cards off the screen still cost little: the browser skips their
 * layout and painting (`content-visibility: auto`) and keeps the height
 * they last had, so the scroll bar does not jump.
 */
export function DiscussionWorkspacePageFeed({
  cards,
  renderCard,
  focusKey,
}: DiscussionWorkspacePageFeedProps) {
  const feedRef = useRef<HTMLDivElement>(null);
  useKeepFocusedRowInView(feedRef, focusKey);

  return (
    <div
      ref={feedRef}
      data-discussion-workspace-page-feed
      data-discussion-entry-count={cards.length}
      className="w-full"
    >
      {cards.map((card) => {
        const itemKey = getDiscussionWorkspaceItemKey(card);
        return (
          <div
            key={itemKey}
            data-discussion-workspace-row
            data-item-key={itemKey}
            className="[contain-intrinsic-size:auto_122px] [content-visibility:auto]"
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
