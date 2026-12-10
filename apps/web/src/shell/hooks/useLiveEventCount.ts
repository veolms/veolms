import { useWorkshopHomeList } from "../../services/workshops";

/**
 * How many classes and meetings a learner has coming up or running, for
 * the count on Live (like the unread count on Chats). The same items keep
 * Live in their menu (see useShellSession): theirs, or any class running
 * now. Reads the list the shell already asks for; asks nothing itself, so
 * staff menus show none.
 */
export function useLiveEventCount(): number {
  const list = useWorkshopHomeList({ enabled: false });
  return (list.data?.items ?? []).filter(
    (item) =>
      item.state !== "ended" &&
      (item.registered || item.state === "live" || item.state === "join_open"),
  ).length;
}
