import { lazy, Suspense } from "react";
import type { Route } from "./+types/course-lesson-edit";
import { getRouteMeta } from "../routing/routeDescriptors";

// The page (and the editors it opens) loads only when this route does.
const LessonEditPage = lazy(
  () => import("../courses/lesson-edit/LessonEditPage"),
);

export function meta({ location, matches, params }: Route.MetaArgs) {
  return Object.entries(
    getRouteMeta(matches.at(-1)?.id, params, location.pathname),
  ).map(([name, content]) =>
    name === "title" ? { title: content } : { name, content },
  );
}

export default function CourseLessonEditRoute() {
  return (
    <Suspense fallback={null}>
      <LessonEditPage />
    </Suspense>
  );
}
