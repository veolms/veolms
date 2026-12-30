import type { CourseSummary } from "@veolms/contracts";
import { useEffect } from "react";
import { scheduleWarmUp } from "../../lib/scheduleWarmUp";

let heroVideoPressed = false;
let stopPreparing: (() => void) | undefined;

/** The visitor plays the hero's video instead: the line is that video's. */
export function endFirstFreeLessonPreparation(): void {
  heroVideoPressed = true;
  stopPreparing?.();
}

/**
 * Prepares the first lesson of the first free course a visitor has on screen,
 * once the page is idle and nothing is being touched (`scheduleWarmUp`): the
 * one lesson known to play for a visitor without asking the server. Once a
 * page. Not for a signed-in learner, whose start answers the server records
 * as lessons opened.
 */
export function useFirstFreeLessonPrepared(
  courses: readonly CourseSummary[],
  visitor: boolean,
) {
  // By their ids, so a page answered again with the same courses is no change.
  const free = courses
    .filter(
      (course) =>
        course.pricing.pricingType === "free" && course.canSelfEnroll !== false,
    )
    .map((course) => `${course.id} ${course.slug}`)
    .join("\n");

  useEffect(() => {
    if (!visitor || !free || heroVideoPressed) return undefined;
    const slugs = new Map(
      free.split("\n").map((line) => line.split(" ") as [string, string]),
    );
    const cards = [
      ...document.querySelectorAll<HTMLElement>(
        ".guest-home-page [data-course-card-id]",
      ),
    ].filter((card) => slugs.has(card.dataset.courseCardId ?? ""));
    const onScreen = new Set<Element>();
    let cancelWait: (() => void) | undefined;
    let drop: (() => void) | undefined;
    let left = false;
    const prepare = () => {
      const card = cards.find((candidate) => onScreen.has(candidate));
      const slug = slugs.get(card?.dataset.courseCardId ?? "");
      if (!slug) return;
      observer.disconnect();
      void import("../../learning/player/prepareLessonStart")
        .then(({ prepareLessonStart }) => {
          if (!left) drop = prepareLessonStart(slug, 1);
        })
        .catch(() => undefined);
    };
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) onScreen.add(entry.target);
        else onScreen.delete(entry.target);
      }
      cancelWait?.();
      cancelWait = onScreen.size ? scheduleWarmUp(prepare, 4_000) : undefined;
    });
    for (const card of cards) observer.observe(card);
    const stop = () => {
      left = true;
      observer.disconnect();
      cancelWait?.();
      drop?.();
    };
    stopPreparing = stop;
    return stop;
  }, [free, visitor]);
}
