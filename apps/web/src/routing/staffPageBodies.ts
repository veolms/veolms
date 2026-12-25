import { definePrerenderedBody } from "./prerenderedBodies";

/**
 * The staff pages (and Notifications), started with the app.
 *
 * Each page's code was asked for only when the page was drawn: after the app
 * had started, the session was checked and the account's permissions were
 * read, one after another. Orders on a phone-speed opening (laptop slowed
 * 4x, 8 Dec 2026): app ready at 2.5 s, its code asked for then, its data at
 * 3.0 s, shown at 3.5 s. Opened by its address, a page's code is now asked
 * for as the app starts (`warmPageOpenedByAddress`, from entry.client), and,
 * as a prerendered body, it is drawn at once when it is there, without the
 * extra suspended render a bare `lazy()` makes even for loaded code.
 */
export const ordersPageBody = definePrerenderedBody(
  () => import("../orders/OrdersPage"),
  (module) => module.OrdersPage,
);
export const studentsPageBody = definePrerenderedBody(
  () => import("../students/StudentsPage"),
  (module) => module.StudentsPage,
);
export const studentDetailsPageBody = definePrerenderedBody(
  () => import("../students/StudentDetailsPage"),
  (module) => module.StudentDetailsPage,
);
export const analyticsDashboardPageBody = definePrerenderedBody(
  () => import("../analytics/AnalyticsDashboardPage"),
  (module) => module.AnalyticsDashboardPage,
);
export const couponsPageBody = definePrerenderedBody(
  () => import("../coupons/CouponsPage"),
  (module) => module.CouponsPage,
);
export const platformPageBody = definePrerenderedBody(
  () => import("../platform/PlatformPage"),
  (module) => module.PlatformPage,
);
export const teamPageBody = definePrerenderedBody(
  () => import("../team/TeamPage"),
  (module) => module.TeamPage,
);
export const notificationsPageBody = definePrerenderedBody(
  () => import("../notifications/NotificationsPage"),
  (module) => module.NotificationsPage,
);

const PAGES_BY_ADDRESS: [RegExp, { preload: () => Promise<unknown> }][] = [
  [/^\/orders\/?$/u, ordersPageBody],
  [/^\/students\/?$/u, studentsPageBody],
  [/^\/students\/[^/]+\/?$/u, studentDetailsPageBody],
  [/^\/analytics(\/|$)/u, analyticsDashboardPageBody],
  [/^\/coupons(\/|$)/u, couponsPageBody],
  [/^\/platform(\/|$)/u, platformPageBody],
  [/^\/team\/?$/u, teamPageBody],
  [/^\/notifications\/?$/u, notificationsPageBody],
];

/** Starts loading the code of the page this address opens, if it is one of them. */
export function warmPageOpenedByAddress(pathname: string): void {
  const page = PAGES_BY_ADDRESS.find(([address]) => address.test(pathname));
  if (page) void page[1].preload().catch(() => undefined);
}
