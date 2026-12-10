import { useWorkshopHomeList } from "../../services/workshops";

/**
 * How many of a learner's classes and meetings are running or open to join
 * now, for the count on Live. Reads the list the shell already asks for
 * (see useShellSession); asks nothing itself, so staff menus show none.
 */
export function useLiveNowCount(): number {
  const list = useWorkshopHomeList({ enabled: false });
  return (list.data?.items ?? []).filter(
    (item) =>
      item.registered && (item.state === "live" || item.state === "join_open"),
  ).length;
}
