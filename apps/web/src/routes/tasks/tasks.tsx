import type { Route } from "./+types/tasks";
import { getRouteMeta } from "../../routing/routeDescriptors";
import { TasksPage } from "../../tasks/TasksPage";

export function meta({ location, matches, params }: Route.MetaArgs) {
  return Object.entries(
    getRouteMeta(matches.at(-1)?.id, params, location.pathname),
  ).map(([name, content]) =>
    name === "title" ? { title: content } : { name, content },
  );
}

export default function TasksRoute() {
  return <TasksPage />;
}
