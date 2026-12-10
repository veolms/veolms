/**
 * Whether an item of a learner's Live list keeps Live open to them: theirs
 * (registered or invited), or any class running right now, while it has
 * not ended. An open workshop they haven't joined doesn't count.
 *
 * One rule for the menu item, its count and the /workshops page itself
 * (useShellSession, useLiveEventCount), so a learner can open the page
 * exactly when the menu offers it.
 */
export function isLearnerLiveEvent(item: {
  state: string;
  registered: boolean;
}): boolean {
  return (
    item.state !== "ended" &&
    (item.registered || item.state === "live" || item.state === "join_open")
  );
}
