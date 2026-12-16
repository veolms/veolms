import {
  workshopSessionState,
  type WorkshopSessionState,
} from "@veolms/contracts";
/** Where a course lesson opens in the player, without knowing its number. */
export function lessonPathOf(
  courseSlug: string | null | undefined,
  lessonId: string | null | undefined,
): string | null {
  return courseSlug && lessonId
    ? `/learn/${courseSlug}?lessonId=${lessonId}`
    : null;
}

/**
 * Where a session is, for learners: by the clock, except that a class in
 * our own room the host ended is over, and one they started early is on.
 */
export function sessionStateOf(
  row: {
    starts_at: Date;
    ends_at: Date;
    delivery: string;
    live_state: string;
  },
  now: Date,
): WorkshopSessionState {
  if (row.delivery === "live") {
    if (row.live_state === "live") return "live";
    if (row.live_state === "ended") return "ended";
  }
  return workshopSessionState(row.starts_at, row.ends_at, now);
}

/**
 * Who a workshop is for: a course's learners, buyers, or every learner. A
 * meeting is for the people invited to it.
 */
export function audienceOf(row: {
  course_id: string | null;
  price_minor: number | null;
  kind: "workshop" | "meeting";
}): "everyone" | "course" | "paid" | "invited" {
  if (row.kind === "meeting") return "invited";
  if (row.course_id) return "course";
  if (row.price_minor !== null && row.price_minor > 0) return "paid";
  return "everyone";
}
