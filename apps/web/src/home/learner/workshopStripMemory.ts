import type { WorkshopHomeCard } from "@veolms/contracts";

export function joinableBy(card: WorkshopHomeCard): boolean {
  return (
    card.registered && (card.state === "live" || card.state === "join_open")
  );
}

/**
 * Closing the bar hides it until something changes: a new workshop, another
 * time, or one of them opening for joining (the one moment it must not be
 * missed).
 */
export function dismissKey(cards: WorkshopHomeCard[]): string {
  return `veolms:workshop-strip:${cards
    .map(
      (card) =>
        `${card.sessionId}:${joinableBy(card) ? "join" : "soon"}:${card.startsAt}`,
    )
    .sort()
    .join(",")}`;
}

export function readDismissed(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function writeDismissed(key: string): void {
  try {
    window.localStorage.setItem(key, "1");
  } catch {
    // Closed for this visit only.
  }
}
