import { isSitePath } from "@veolms/contracts";

/** A page a person came from. */
export interface FromPage {
  /** Kept on the ticket, for the team to open. */
  path: string;
  /** What kind of page it is: all the AI is told. */
  label: string;
}

/**
 * The pages a report may be about. Any other address is dropped: it may hold
 * a key (an invitation, a sign-in link) or say nothing about the problem.
 */
const PAGES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/learn\/[^/]+/, "Lesson player"],
  [/^\/courses\/enrolled$/, "Enrolled courses"],
  [/^\/courses\/(?:create|[^/]+\/edit)(?:\/|$)/, "Course editor"],
  [/^\/(?:courses|explore-courses)$/, "Course list"],
  [/^\/courses\/(?:free|not-enrolled|wishlist)$|^\/wishlist$/, "Course list"],
  [/^\/(?:courses|explore-courses)\/[^/]+/, "Course page"],
  [/^\/quizzes\/attempt\//, "Quiz attempt"],
  [/^\/quizzes(?:\/|$)/, "Quizzes"],
  [/^\/practice(?:\/|$)/, "Coding practice"],
  [/^\/certificates$/, "Certificates"],
  [/^\/purchase-history$/, "Purchase history"],
  [/^\/orders$/, "Orders"],
  [/^\/coupons(?:\/|$)/, "Coupons"],
  [/^\/discussions(?:\/|$)/, "Discussions"],
  [/^\/workshops(?:\/|$)/, "Workshops"],
  [/^\/progress(?:\/|$)/, "Progress"],
  [/^\/reviews$/, "Reviews"],
  [/^\/settings(?:\/|$)/, "Settings"],
  [/^\/notifications$/, "Notifications"],
  [/^\/(?:dashboard|home)$/, "Home"],
  [/^\/tasks(?:\/|$)/, "Tasks"],
  [/^\/analytics(?:\/|$)/, "Analytics"],
  [/^\/marketing(?:\/|$)/, "Marketing"],
  [/^\/students(?:\/|$)/, "Students"],
  [/^\/team(?:\/|$)/, "Team"],
  [/^\/platform(?:\/|$)/, "Platform settings"],
];

export function pageOf(address: string | null | undefined): FromPage | null {
  if (!isSitePath(address)) return null;
  const path = address.split(/[?#]/, 1)[0]!.replace(/(?<=.)\/+$/, "");
  const known = PAGES.find(([pattern]) => pattern.test(path));
  return known && path.length <= 500 ? { path, label: known[1] } : null;
}
