import type { Route } from "./+types/track";
import { getRouteMeta } from "../../routing/routeDescriptors";
import { ChallengeTrackPage } from "../../coding-challenge/track/ChallengeTrackPage";

export function meta({ location, matches, params }: Route.MetaArgs) {
  return Object.entries(
    getRouteMeta(matches.at(-1)?.id, params, location.pathname),
  ).map(([name, content]) =>
    name === "title" ? { title: content } : { name, content },
  );
}

export default function ChallengeTrackPageRoute() {
  return <ChallengeTrackPage />;
}
