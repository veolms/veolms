import type { Route } from "./+types/patterns";
import { getRouteMeta } from "../../routing/routeDescriptors";
import { PatternMapPage } from "../../coding-challenge/patterns/PatternMapPage";

export function meta({ location, matches, params }: Route.MetaArgs) {
  return Object.entries(
    getRouteMeta(matches.at(-1)?.id, params, location.pathname),
  ).map(([name, content]) =>
    name === "title" ? { title: content } : { name, content },
  );
}

export default function ChallengePatternsPageRoute() {
  return <PatternMapPage />;
}
