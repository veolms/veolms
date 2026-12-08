import type { Route } from "./+types/live";
import "../../styles/components/toast-notification.css";
import "../../styles/shell/controls.css";
import { getRouteMeta } from "../../routing/routeDescriptors";
import { LiveClassPage } from "../../live/LiveClassPage";

export function meta({ location, matches, params }: Route.MetaArgs) {
  return Object.entries(
    getRouteMeta(matches.at(-1)?.id, params, location.pathname),
  ).map(([name, content]) =>
    name === "title" ? { title: content } : { name, content },
  );
}

/**
 * The live class route. It sits outside the academy layout (no shell), so
 * it brings the toast and select (device picker) styles that layout would
 * otherwise load.
 */
export default function WorkshopLiveRoute() {
  return <LiveClassPage />;
}
