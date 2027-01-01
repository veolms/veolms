import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { ChartBarIcon as ChartBar } from "@phosphor-icons/react/ChartBar";
import { ExamIcon as Exam } from "@phosphor-icons/react/Exam";
import { GearSixIcon as GearSix } from "@phosphor-icons/react/GearSix";
import { HouseIcon as House } from "@phosphor-icons/react/House";
import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import { LifebuoyIcon as Lifebuoy } from "@phosphor-icons/react/Lifebuoy";
import { MegaphoneIcon as Megaphone } from "@phosphor-icons/react/Megaphone";
import { ToteIcon as Tote } from "@phosphor-icons/react/Tote";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import { UsersThreeIcon as UsersThree } from "@phosphor-icons/react/UsersThree";
import { ChatCircleDotsIcon as ChatCircleDots } from "@phosphor-icons/react/ChatCircleDots";
import { ChatsCircleIcon as ChatsCircle } from "@phosphor-icons/react/ChatsCircle";
import { SmileyIcon as Smiley } from "@phosphor-icons/react/Smiley";
import { SlidersHorizontalIcon as SlidersHorizontal } from "@phosphor-icons/react/SlidersHorizontal";
import { SquaresFourIcon as SquaresFour } from "@phosphor-icons/react/SquaresFour";
import { TagIcon as Tag } from "@phosphor-icons/react/Tag";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import type { Icon } from "@phosphor-icons/react";
import type { SidebarPreferences } from "../settings/settingsPreferences";
import { canOpenNavigationPath } from "./navigationPermissions";

export interface NavigationItemMetadata {
  id: string;
  routeLink: string;
  parentId: string | null;
  source: "default";
  /**
   * In the menu the page is built and hydrated with only, shown where this
   * browser's account opens on the admin's dashboard (see
   * getPrerenderedNavigationItems).
   */
  adminHintOnly?: true;
}

export type NavigationItem = readonly [
  label: string,
  icon: Icon,
  metadata?: NavigationItemMetadata,
];

export type NavigationItemWithMetadata = NavigationItem;

const createNavigationItem = (
  id: string,
  label: string,
  icon: Icon,
  routeLink: string,
): NavigationItem => [
  label,
  icon,
  { id, routeLink, parentId: null, source: "default" },
];

// Students and signed-out visitors share the same order. Staff menus preserve
// the relative order of shared destinations.
const studentNavigation: readonly NavigationItem[] = [
  createNavigationItem("student-home", "Home", House, "/"),
  createNavigationItem("student-courses", "Courses", BookOpen, "/courses"),
  createNavigationItem(
    "student-discussions",
    "Discussions",
    ChatCircleDots,
    "/discussions",
  ),
  createNavigationItem("student-chat", "Chats", ChatsCircle, "/chat"),
  // Every workshop open to them, live ones first: the home banner shows only
  // the next one, and can be closed.
  createNavigationItem("student-workshops", "Live", VideoCamera, "/workshops"),
  // No Coding Lab item (owner, 25 Nov 2026): practice is opened from its
  // lecture, and the overview with every course's questions is on Progress.
  createNavigationItem("student-settings", "Settings", GearSix, "/settings"),
];

const creatorNavigation: readonly NavigationItem[] = [
  createNavigationItem("creator-courses", "Courses", BookOpen, "/courses"),
  createNavigationItem(
    "creator-discussions",
    "Discussions",
    ChatCircleDots,
    "/discussions",
  ),
  createNavigationItem("creator-chat", "Chats", ChatsCircle, "/chat"),
  createNavigationItem("creator-tasks", "Tasks", ListChecks, "/tasks"),
  createNavigationItem(
    "creator-dashboard",
    "Dashboard",
    SquaresFour,
    "/dashboard",
  ),
  createNavigationItem("creator-students", "Students", Users, "/students"),
  createNavigationItem(
    "creator-analytics",
    "Analytics",
    ChartBar,
    "/analytics",
  ),
  createNavigationItem("creator-orders", "Orders", Tote, "/orders"),
  createNavigationItem("creator-workshops", "Live", VideoCamera, "/workshops"),
  createNavigationItem("creator-settings", "Settings", GearSix, "/settings"),
];

const adminNavigation: readonly NavigationItem[] = [
  createNavigationItem("admin-home", "Home", House, "/dashboard"),
  createNavigationItem("creator-courses", "Courses", BookOpen, "/courses"),
  createNavigationItem(
    "creator-discussions",
    "Discussions",
    ChatCircleDots,
    "/discussions",
  ),
  createNavigationItem("creator-chat", "Chats", ChatsCircle, "/chat"),
  // Tasks given to the team, and what each person has to do.
  createNavigationItem("admin-tasks", "Tasks", ListChecks, "/tasks"),
  createNavigationItem("creator-orders", "Orders", Tote, "/orders"),
  createNavigationItem("creator-students", "Students", Users, "/students"),
  createNavigationItem(
    "creator-analytics",
    "Analytics",
    ChartBar,
    "/analytics",
  ),
  createNavigationItem("admin-coupons", "Coupons", Tag, "/coupons"),
  // The academy's quizzes: building them, who they are assigned to, and
  // their attempts and results.
  createNavigationItem("admin-quizzes", "Quizzes", Exam, "/quizzes"),
  // Live sessions: schedule, publish, run.
  createNavigationItem("admin-workshops", "Live", VideoCamera, "/workshops"),
  // Emails to students: broadcasts, automations, their results.
  createNavigationItem("admin-marketing", "Marketing", Megaphone, "/marketing"),
  // Problems learners report, and the feedback they send.
  createNavigationItem("admin-support", "Support", Lifebuoy, "/support-inbox"),
  createNavigationItem(
    "admin-feedback",
    "Feedback",
    Smiley,
    "/support-inbox/feedback",
  ),
  // Academy-wide settings, the home page among them.
  createNavigationItem(
    "admin-platform",
    "Platform",
    SlidersHorizontal,
    "/platform",
  ),
  // Who works on the academy and what each person may do.
  createNavigationItem("admin-team", "Team", UsersThree, "/team"),
  createNavigationItem("creator-settings", "Settings", GearSix, "/settings"),
];

/** What the sidebar knows of a team member beyond admin or instructor. */
export interface TeamNavigationAccess {
  roles: readonly string[];
  /** Null while capabilities load: only pages anyone may open show. */
  permissions: readonly string[] | null;
}

/** On the team in some role other than (or besides) instructor. */
function holdsOtherTeamRole(roles: readonly string[]): boolean {
  return roles.some((role) => {
    const name = role.trim().toLowerCase();
    return name !== "student" && name !== "instructor" && name !== "creator";
  });
}

export function getRoleNavigationItems(
  role: "student" | "creator",
  isAdmin = false,
  team?: TeamNavigationAccess,
): readonly NavigationItem[] {
  if (role === "student") return studentNavigation;
  if (isAdmin) return adminNavigation;
  if (!team) return creatorNavigation;
  // An instructor alone keeps their usual menu, less any page their
  // permissions do not open; it shows whole while those load. Any other team
  // role gets the staff menu, cut down the same way; until permissions are
  // known, only pages that need none, so nothing appears and then vanishes.
  const permissions = new Set(team.permissions ?? []);
  const opens = ([, , metadata]: NavigationItem) =>
    canOpenNavigationPath(metadata?.routeLink ?? "/", permissions);
  if (!holdsOtherTeamRole(team.roles)) {
    return team.permissions
      ? creatorNavigation.filter(opens)
      : creatorNavigation;
  }
  return adminNavigation.filter(opens);
}

/**
 * The menu the page is built and hydrated with, before anything about the
 * session is known: a learner's, with the admin's other items in their
 * places (a learner's items are all in an admin's menu, in the same order).
 * Those are shown only where the document's head found that this browser's
 * account opens on the admin's dashboard (`data-home-hint`, see
 * store/homeHint.ts; SidebarNavigation hides them otherwise). An admin's
 * sidebar then has its items from the first paint, not from when the app has
 * started (0.4 to 0.5 s later on a laptop, 2 Dec 2026); anyone else's is as
 * it was. A phone's bottom bar is not concerned: its four items are the same
 * for both. Once the page runs, the menu is the account's own
 * (getRoleNavigationItems). Live is the admin's only here: a learner's shows
 * once their list says there is something on (useShellSession), so the page
 * never starts with it.
 */
const prerenderedNavigation: readonly NavigationItem[] = adminNavigation.map(
  (item) =>
    (item[0] === "Live"
      ? undefined
      : studentNavigation.find(([label]) => label === item[0])) ??
    ([
      item[0],
      item[1],
      { ...(item[2] as NavigationItemMetadata), adminHintOnly: true },
    ] as const),
);

export function getPrerenderedNavigationItems(): readonly NavigationItem[] {
  return prerenderedNavigation;
}

/** Public visitors get the same navigation as a student while `/auth/me` is resolving. */
export function getPublicNavigationItems(): readonly NavigationItem[] {
  return studentNavigation;
}

// Yellow and mint are too pale for a light sidebar: light themes hold them at
// a lightness that reads (3:1), dark themes draw them as they are.
const paleTone = (color: string) =>
  `oklch(from ${color} clamp(var(--tone-min-l), l, max(var(--tone-max-l), 0.6)) c h)`;

// Neighbouring menu items take colours from different parts of the spectrum,
// so the multicolour sidebar does not read as shades of one hue.
const navigationTones: Record<string, string> = {
  Home: "#5da9ff",
  Dashboard: "#5da9ff",
  Courses: "#f472b6",
  Coupons: paleTone("#fbbf24"),
  Platform: "#38bdf8",
  Team: "#818cf8",
  Support: "#fb7185",
  Feedback: paleTone("#a3e635"),
  Students: paleTone("#2dd4bf"),
  Reviews: paleTone("#f1be4b"),
  "My Quiz": "#f87171",
  Quizzes: "#fb923c",
  Discussions: paleTone("#4ade80"),
  Progress: "#fb923c",
  Analytics: "#f09c4e",
  Orders: "#d68eea",
  "Purchase History": "#d68eea",
  Messages: "#63c8d5",
  Chats: paleTone("#25d0a8"),
  // Live: the red of an on-air light.
  Live: "#ef4444",
  Notifications: paleTone("#f1be4b"),
  Settings: "#a16cff",
  // Dock controls that are not pages.
  // The colour theme button takes the theme's own primary colour.
  Appearance: "var(--accent)",
  "Reading mode": paleTone("#34d399"),
  Fullscreen: "#ff8a55",
  Logout: "#8c9294",
};

export function getDefaultNavigationOrder(
  navigationItems: readonly NavigationItemWithMetadata[],
): string[] {
  return navigationItems.map(([label]) => label);
}

export function getNavigationPreferenceStorageKey(
  preference: "order",
  role: string,
  userId?: string | null,
): string {
  // Keep the old key for anonymous callers and backwards-compatible tests.
  // Authenticated callers must include the account id or one user's sidebar
  // choices can leak into another user's session in the same browser.
  return userId
    ? `veolms-navigation-${preference}-${userId}-${role}`
    : `veolms-navigation-${preference}-${role}`;
}

/**
 * Menu items that took a new name, by their old one: a saved menu order keeps
 * the item where its owner put it.
 */
const RENAMED_ITEMS: Readonly<Record<string, string>> = {
  // The Home Page screen became the Platform page's first tab.
  "Home Page": "Platform",
};

export function getInitialNavigationOrder(
  role: string,
  navigationItems: readonly NavigationItemWithMetadata[],
  userId?: string | null,
): string[] {
  const defaultOrder = getDefaultNavigationOrder(navigationItems);
  if (typeof window === "undefined") return defaultOrder;

  try {
    const parsedOrder: unknown = JSON.parse(
      localStorage.getItem(
        getNavigationPreferenceStorageKey("order", role, userId),
      ) || "[]",
    );
    if (!Array.isArray(parsedOrder)) return defaultOrder;
    const savedOrder = parsedOrder
      .map((label: unknown) =>
        typeof label === "string" ? (RENAMED_ITEMS[label] ?? label) : label,
      )
      .filter(
        (label): label is string =>
          typeof label === "string" && defaultOrder.includes(label),
      );
    const validSavedOrder = savedOrder.filter(
      (label, index) =>
        defaultOrder.includes(label) && savedOrder.indexOf(label) === index,
    );
    return [
      ...validSavedOrder,
      ...defaultOrder.filter((label) => !validSavedOrder.includes(label)),
    ];
  } catch {
    return defaultOrder;
  }
}

export function getOrderedNavigation(
  order: readonly string[] | undefined,
  navigationItems: readonly NavigationItemWithMetadata[],
): NavigationItemWithMetadata[] {
  const itemByLabel = new Map(navigationItems.map((item) => [item[0], item]));
  const orderedLabels = [
    ...(order || []),
    ...navigationItems.map(([label]) => label),
  ].filter(
    (label, index, labels) =>
      itemByLabel.has(label) && labels.indexOf(label) === index,
  );
  return orderedLabels.map((label) => itemByLabel.get(label)!);
}

export type NavigationOrderPosition = "before" | "after";

export function reorderNavigationOrder(
  order: readonly string[],
  sourceLabel: string,
  targetLabel: string,
  position: NavigationOrderPosition = "before",
): string[] {
  if (
    !sourceLabel ||
    !targetLabel ||
    sourceLabel === targetLabel ||
    !order.includes(sourceLabel) ||
    !order.includes(targetLabel)
  ) {
    return [...order];
  }

  const nextOrder = [...order];
  nextOrder.splice(nextOrder.indexOf(sourceLabel), 1);
  const targetIndex = nextOrder.indexOf(targetLabel);
  nextOrder.splice(
    targetIndex + (position === "after" ? 1 : 0),
    0,
    sourceLabel,
  );
  return nextOrder;
}

export function getMobilePrimaryNavigation(
  role: string,
  navigation: readonly NavigationItemWithMetadata[],
): NavigationItemWithMetadata[] {
  // Learners: Home, Courses, Discussions and Chats, then "You" (Chats would
  // otherwise only be reachable from the side menu on a phone).
  const capacity = 4;
  return navigation.slice(0, capacity);
}

export function getMobileOverflowNavigation(
  navigation: readonly NavigationItem[],
  primaryNavigation: readonly NavigationItem[],
): NavigationItem[] {
  const primaryLabels = new Set(primaryNavigation.map(([label]) => label));
  return navigation.filter(([label]) => !primaryLabels.has(label));
}

export function getNavigationDestination(
  destination: string | NavigationItemWithMetadata,
): string {
  if (typeof destination !== "string") {
    return destination[2]?.routeLink || destination[0];
  }
  return destination;
}

export function getNavigationIconColor(
  label: string,
  sidebarPreferences?: SidebarPreferences | null,
): string {
  if (sidebarPreferences?.iconStyle !== "monochrome")
    return navigationTones[label] || "#8c9294";
  if (sidebarPreferences?.monochromeMode === "neutral") return "var(--text)";
  if (sidebarPreferences?.monochromeMode === "custom")
    return sidebarPreferences.monochromeColor || "#6c78ff";
  return "var(--accent)";
}
