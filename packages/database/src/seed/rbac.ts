import { randomUUID } from "node:crypto";

import { sql, type Kysely } from "kysely";
import { permissions, type Permission } from "@veolms/contracts";
import type { Database } from "../schema/index.ts";

export const SYSTEM_ROLES = {
  admin: {
    id: "00000000-0000-4000-8000-000000000000",
    name: "admin",
    description: "System administrator with full platform access",
    is_system: true,
  },
  instructor: {
    id: "00000000-0000-4000-8000-000000000001",
    name: "instructor",
    description: "Course instructor and author",
    is_system: true,
  },
  student: {
    id: "00000000-0000-4000-8000-000000000002",
    name: "student",
    description: "Enrolled student",
    is_system: true,
  },
  course_manager: {
    id: "00000000-0000-4000-8000-000000000003",
    name: "course_manager",
    description: "Full course lifecycle and curriculum management",
    is_system: true,
  },
  content_editor: {
    id: "00000000-0000-4000-8000-000000000004",
    name: "content_editor",
    description: "Curriculum and lesson content editing",
    is_system: true,
  },
  thumbnail_editor: {
    id: "00000000-0000-4000-8000-000000000005",
    name: "thumbnail_editor",
    description: "Course and lesson thumbnails only",
    is_system: true,
  },
  teaching_assistant: {
    id: "00000000-0000-4000-8000-000000000007",
    name: "teaching_assistant",
    description: "Grading and discussion moderation",
    is_system: true,
  },
  reviewer: {
    id: "00000000-0000-4000-8000-000000000008",
    name: "reviewer",
    description: "Preview draft course content read-only",
    is_system: true,
  },
  analytics_viewer: {
    id: "00000000-0000-4000-8000-000000000009",
    name: "analytics_viewer",
    description: "Read-only analytics across courses and revenue",
    is_system: true,
  },
  veolms_team: {
    id: "00000000-0000-4000-8000-00000000000a",
    name: "VeoLMS Team",
    description:
      "The in-house team: sees everything read-only, except revenue and orders",
    is_system: true,
  },
  ta: {
    id: "00000000-0000-4000-8000-00000000000b",
    name: "TA",
    description:
      "Teacher assistant: learns every published course and answers learners' discussions",
    is_system: true,
  },
} as const;

export const ROLES = {
  admin: SYSTEM_ROLES.admin,
  instructor: SYSTEM_ROLES.instructor,
  student: SYSTEM_ROLES.student,
} as const;

export const STANDARD_FEATURES = [
  {
    feature_key: "quizzes",
    description: "Quiz and assessment system",
    enabled: true,
  },
  {
    feature_key: "certificates",
    description: "Course completion certificates",
    enabled: true,
  },
  {
    feature_key: "payments",
    description: "Paid course enrollment and commerce",
    enabled: true,
  },
  {
    feature_key: "live_classes",
    description: "Live class integration",
    enabled: true,
  },
  {
    feature_key: "discussions",
    description: "Community discussions and Q&A",
    enabled: true,
  },
  {
    feature_key: "custom_branding",
    description: "Organization branding and custom domains",
    enabled: true,
  },
  {
    feature_key: "advanced_analytics",
    description: "Advanced reporting and analytics",
    enabled: true,
  },
  {
    feature_key: "team_custom_roles",
    description: "Custom team roles built from permissions",
    enabled: true,
  },
] as const;

export const ROLE_CAPABILITY_MAPPINGS: Record<
  keyof typeof SYSTEM_ROLES,
  readonly Permission[]
> = {
  admin: permissions, // all platform capabilities
  course_manager: [
    "course.read",
    "course.preview",
    "course.create",
    "course.details.update",
    "course.thumbnail.update",
    "course.pricing.update",
    "course.curriculum.update",
    "course.publish",
    "course.unpublish",
    "course.archive",
    "course.delete",
    "lesson.read",
    "lesson.create",
    "lesson.details.update",
    "lesson.content.update",
    "lesson.video.update",
    "lesson.thumbnail.update",
    "lesson.reorder",
    "lesson.publish",
    "lesson.delete",
    "quiz.read",
    "quiz.create",
    "quiz.settings.update",
    "quiz.questions.manage",
    "quiz.publish",
    "quiz.delete",
    "coding.read",
    "coding.manage",
    "assignment.read",
    "assignment.create",
    "assignment.update",
    "assignment.publish",
    "assignment.delete",
    "submission.read",
    "submission.grade",
    "enrollment.read",
    "enrollment.create",
    "discussion.read",
    "discussion.moderate",
    "analytics.course.read",
    "analytics.overview.read",
    "certificate.issue",
  ],
  content_editor: [
    "course.read",
    "course.preview",
    "course.details.update",
    "course.thumbnail.update",
    "course.curriculum.update",
    "lesson.read",
    "lesson.create",
    "lesson.details.update",
    "lesson.content.update",
    "lesson.video.update",
    "lesson.thumbnail.update",
    "lesson.reorder",
    // Publishing a lesson used to come with editing its details.
    "lesson.publish",
    "quiz.read",
    "quiz.create",
    "quiz.settings.update",
    "quiz.questions.manage",
    "coding.read",
    "coding.manage",
    "assignment.read",
    "assignment.create",
    "assignment.update",
  ],
  thumbnail_editor: [
    "course.read",
    "course.thumbnail.update",
    "lesson.read",
    "lesson.thumbnail.update",
  ],
  // Course routes check these platform-wide; the course services still
  // limit an instructor to the courses they own.
  instructor: [
    "course.read",
    "course.preview",
    "course.create",
    "course.publish",
    "course.unpublish",
    "course.archive",
    "course.delete",
    "course.details.update",
    "course.thumbnail.update",
    "course.pricing.update",
    "course.curriculum.update",
    "lesson.read",
    "lesson.create",
    "lesson.details.update",
    "lesson.content.update",
    "lesson.video.update",
    "lesson.thumbnail.update",
    "lesson.reorder",
    "lesson.publish",
    "lesson.delete",
    "quiz.read",
    "quiz.create",
    "quiz.settings.update",
    "quiz.questions.manage",
    "quiz.publish",
    "quiz.delete",
    "coding.read",
    "coding.manage",
    "assignment.read",
    "assignment.create",
    "assignment.update",
    "assignment.publish",
    "submission.read",
    "submission.grade",
    "discussion.read",
    "discussion.moderate",
    "analytics.course.read",
    "analytics.overview.read",
    "certificate.issue",
    // Scoped to their own courses by the services.
    "student.read",
    "coupon.read",
    "coupon.manage",
    "enrollment.read",
    // Chat: their own course groups. Restricting across all chats is
    // limited to learners they teach, and admins are told.
    "chat.moderate",
    "chat.restrict_platform",
    // Workshops: run their own live sessions.
    "workshop.read",
    "workshop.manage",
    // Short links on the site's own domain (Settings > Links).
    "link.manage",
  ],
  teaching_assistant: [
    "course.read",
    "lesson.read",
    "quiz.read",
    "coding.read",
    "assignment.read",
    "submission.read",
    "submission.grade",
    "discussion.read",
    "discussion.moderate",
    "chat.moderate",
  ],
  reviewer: [
    "course.read",
    "course.preview",
    "lesson.read",
    "quiz.read",
    "coding.read",
    "assignment.read",
  ],
  analytics_viewer: [
    "analytics.course.read",
    "analytics.overview.read",
    "analytics.revenue.read",
    "analytics.learning.read",
    "analytics.learners.read",
    "analytics.conversion.read",
    "analytics.delivery.read",
    "analytics.storage.read",
    "analytics.video_quality.read",
    "course.read",
  ],
  // Every read-only key but money: no revenue analytics, no orders. Kept
  // equal to migration 20261028160000 by hand.
  veolms_team: [
    "course.read",
    "course.preview",
    "lesson.read",
    "quiz.read",
    "coding.read",
    "submission.read",
    "student.read",
    "enrollment.read",
    "discussion.read",
    "analytics.course.read",
    "analytics.overview.read",
    "coupon.read",
    "platform.settings.read",
    "team.read",
    "role.read",
  ],
  // A TA account's default: the learning space for published courses and
  // answering learners' discussions there. Kept equal to migration
  // 20261208100000 by hand. More comes from roles an admin adds.
  ta: ["learning.browse", "discussion.respond"],
  student: [], // Student content access is governed by active course enrollments, not administrative roles
};

// Legacy Menus definition for sidenav menu compatibility
export const MENUS = {
  dashboard: {
    id: "00000000-0000-4000-9000-000000000001",
    parentId: null,
    label: "Dashboard",
    routeLink: "/dashboard",
    icon: "SquaresFour",
    expanded: false,
    checkList: null,
    isBoth: false,
  },
  creatorCourses: {
    id: "00000000-0000-4000-9000-000000000002",
    parentId: null,
    label: "Courses",
    routeLink: "/courses",
    icon: "BookOpen",
    expanded: false,
    checkList: null,
    isBoth: false,
  },
  students: {
    id: "00000000-0000-4000-9000-000000000003",
    parentId: null,
    label: "Students",
    routeLink: "/students",
    icon: "Users",
    expanded: false,
    checkList: null,
    isBoth: false,
  },
  discussions: {
    id: "00000000-0000-4000-9000-000000000004",
    parentId: null,
    label: "Discussions",
    routeLink: "/discussions",
    icon: "ChatCircleDots",
    expanded: false,
    checkList: null,
    isBoth: true,
  },
  analytics: {
    id: "00000000-0000-4000-9000-000000000005",
    parentId: null,
    label: "Analytics",
    routeLink: "/analytics",
    icon: "ChartBar",
    expanded: false,
    checkList: null,
    isBoth: false,
  },
  orders: {
    id: "00000000-0000-4000-9000-000000000006",
    parentId: null,
    label: "Orders",
    routeLink: "/orders",
    icon: "Tote",
    expanded: false,
    checkList: null,
    isBoth: false,
  },
  settings: {
    id: "00000000-0000-4000-9000-000000000007",
    parentId: null,
    label: "Settings",
    routeLink: "/settings",
    icon: "GearSix",
    expanded: false,
    checkList: null,
    isBoth: true,
  },
  home: {
    id: "00000000-0000-4000-9000-000000000008",
    parentId: null,
    label: "Home",
    routeLink: "/home",
    icon: "House",
    expanded: false,
    checkList: null,
    isBoth: false,
  },
  studentCourses: {
    id: "00000000-0000-4000-9000-000000000009",
    parentId: null,
    label: "Courses",
    routeLink: "/courses",
    icon: "BookOpen",
    expanded: false,
    checkList: null,
    isBoth: false,
  },
  notification: {
    id: "00000000-0000-4000-9000-000000000010",
    parentId: null,
    label: "Notification",
    routeLink: "/notifications",
    icon: "Bell",
    expanded: false,
    checkList: null,
    isBoth: false,
  },
  coupons: {
    id: "00000000-0000-4000-9000-000000000018",
    parentId: null,
    label: "Coupons",
    routeLink: "/coupons",
    icon: "Tag",
    expanded: false,
    checkList: null,
    isBoth: false,
  },

  // Student Menus
  myCourses: {
    id: "00000000-0000-4000-9000-000000000012",
    parentId: null,
    label: "My Courses",
    routeLink: "/my-courses",
    icon: "GraduationCap",
    expanded: false,
    checkList: null,
    isBoth: false,
  },
  orderHistory: {
    id: "00000000-0000-4000-9000-000000000014",
    parentId: null,
    label: "Purchase History",
    routeLink: "/purchase-history",
    icon: "Tote",
    expanded: false,
    checkList: null,
    isBoth: false,
  },
  quizzes: {
    id: "00000000-0000-4000-8000-000000000701",
    parentId: null,
    label: "Quizzes",
    routeLink: "/quizzes",
    icon: "CheckCircle",
    expanded: false,
    checkList: null,
    isBoth: true,
  },
} as const;

export const ROLE_MENU_PERMISSIONS: Record<
  keyof typeof SYSTEM_ROLES,
  Array<{
    menuId: string;
    canCreate: boolean;
    canRead: boolean;
    canUpdate: boolean;
    canDelete: boolean;
  }>
> = {
  admin: Object.values(MENUS).map((m) => ({
    menuId: m.id,
    canCreate: true,
    canRead: true,
    canUpdate: true,
    canDelete: true,
  })),
  instructor: [
    {
      menuId: MENUS.dashboard.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
    {
      menuId: MENUS.creatorCourses.id,
      canCreate: true,
      canRead: true,
      canUpdate: true,
      canDelete: true,
    },
    {
      menuId: MENUS.students.id,
      canCreate: false,
      canRead: true,
      canUpdate: true,
      canDelete: false,
    },
    {
      menuId: MENUS.discussions.id,
      canCreate: true,
      canRead: true,
      canUpdate: true,
      canDelete: true,
    },
    {
      menuId: MENUS.quizzes.id,
      canCreate: true,
      canRead: true,
      canUpdate: true,
      canDelete: false,
    },
    {
      menuId: MENUS.analytics.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
    {
      menuId: MENUS.orders.id,
      canCreate: false,
      canRead: true,
      canUpdate: true,
      canDelete: false,
    },
    {
      menuId: MENUS.settings.id,
      canCreate: true,
      canRead: true,
      canUpdate: true,
      canDelete: true,
    },
  ],
  student: [
    {
      menuId: MENUS.home.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
    {
      menuId: MENUS.studentCourses.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
    {
      menuId: MENUS.myCourses.id,
      canCreate: false,
      canRead: true,
      canUpdate: true,
      canDelete: false,
    },
    {
      menuId: MENUS.quizzes.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
    {
      menuId: MENUS.discussions.id,
      canCreate: true,
      canRead: true,
      canUpdate: true,
      canDelete: false,
    },
    {
      menuId: MENUS.notification.id,
      canCreate: false,
      canRead: true,
      canUpdate: true,
      canDelete: true,
    },
    {
      menuId: MENUS.orderHistory.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
    {
      menuId: MENUS.settings.id,
      canCreate: false,
      canRead: true,
      canUpdate: true,
      canDelete: false,
    },
  ],
  course_manager: [
    {
      menuId: MENUS.dashboard.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
    {
      menuId: MENUS.creatorCourses.id,
      canCreate: true,
      canRead: true,
      canUpdate: true,
      canDelete: true,
    },
    {
      menuId: MENUS.students.id,
      canCreate: false,
      canRead: true,
      canUpdate: true,
      canDelete: false,
    },
    {
      menuId: MENUS.discussions.id,
      canCreate: true,
      canRead: true,
      canUpdate: true,
      canDelete: true,
    },
    {
      menuId: MENUS.quizzes.id,
      canCreate: true,
      canRead: true,
      canUpdate: true,
      canDelete: true,
    },
    {
      menuId: MENUS.analytics.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
    {
      menuId: MENUS.settings.id,
      canCreate: false,
      canRead: true,
      canUpdate: true,
      canDelete: false,
    },
  ],
  content_editor: [
    {
      menuId: MENUS.creatorCourses.id,
      canCreate: false,
      canRead: true,
      canUpdate: true,
      canDelete: false,
    },
    {
      menuId: MENUS.quizzes.id,
      canCreate: true,
      canRead: true,
      canUpdate: true,
      canDelete: false,
    },
    {
      menuId: MENUS.discussions.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
  ],
  thumbnail_editor: [
    {
      menuId: MENUS.creatorCourses.id,
      canCreate: false,
      canRead: true,
      canUpdate: true,
      canDelete: false,
    },
  ],
  teaching_assistant: [
    {
      menuId: MENUS.creatorCourses.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
    {
      menuId: MENUS.students.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
    {
      menuId: MENUS.discussions.id,
      canCreate: true,
      canRead: true,
      canUpdate: true,
      canDelete: false,
    },
    {
      menuId: MENUS.quizzes.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
  ],
  reviewer: [
    {
      menuId: MENUS.creatorCourses.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
    {
      menuId: MENUS.quizzes.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
  ],
  analytics_viewer: [
    {
      menuId: MENUS.analytics.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
    {
      menuId: MENUS.creatorCourses.id,
      canCreate: false,
      canRead: true,
      canUpdate: false,
      canDelete: false,
    },
  ],
  // The web builds its sidebar from permissions; these menus are legacy.
  veolms_team: [],
  ta: [],
};

export async function seedRolesAndPermissions(
  database: Kysely<Database>,
): Promise<void> {
  // 1. Seed Features
  for (const feature of STANDARD_FEATURES) {
    await database
      .insertInto("features")
      .values(feature)
      .onConflict((conflict) =>
        // `enabled` is the default for a new academy only: re-running the
        // seed must not undo a feature an admin switched on or off.
        conflict.column("feature_key").doUpdateSet({
          description: feature.description,
        }),
      )
      .execute();
  }

  // 2. Seed Permissions Catalogue
  const permissionEntries = new Map<string, string>();
  for (let i = 0; i < permissions.length; i++) {
    const key = permissions[i]!;
    const domain = key.split(".")[0] ?? "general";
    const permId = `00000000-0000-4000-b000-${String(i + 1).padStart(12, "0")}`;

    // A permission a migration added keeps the id it was given there, which
    // need not be its place in this list (two branches can each add one).
    // Its place in the list can also be an id a migration already gave to
    // another key (a branch adding keys moves the ones after them); the key
    // then gets a fresh id, as the migrations do. Every lookup is by key.
    const holder = await database
      .selectFrom("permissions")
      .select("permission_key")
      .where("id", "=", permId)
      .executeTakeFirst();
    const stored = await database
      .insertInto("permissions")
      .values({
        id: holder && holder.permission_key !== key ? randomUUID() : permId,
        permission_key: key,
        domain,
        description: `Permission to perform ${key}`,
      })
      .onConflict((conflict) =>
        conflict.column("permission_key").doUpdateSet({
          domain,
          description: `Permission to perform ${key}`,
        }),
      )
      .returning("id")
      .executeTakeFirstOrThrow();
    permissionEntries.set(key, stored.id);
  }

  // 3. Seed System Roles (cleaning up any legacy duplicate IDs first)
  await database
    .deleteFrom("roles")
    .where("id", "=", "00000000-0000-4000-8000-000000000006")
    .execute();

  for (const role of Object.values(SYSTEM_ROLES)) {
    const ownCoursesOnly = role.id === SYSTEM_ROLES.instructor.id;
    await database
      .insertInto("roles")
      .values({
        id: role.id,
        name: role.name,
        description: role.description,
        is_system: true,
        own_courses_only: ownCoursesOnly,
      })
      .onConflict((conflict) =>
        conflict.column("id").doUpdateSet({
          name: role.name,
          description: role.description,
          is_system: true,
          own_courses_only: ownCoursesOnly,
          updated_at: new Date(),
        }),
      )
      .execute();
  }

  // 4. Seed Role Permissions
  for (const [roleKey, rolePermissions] of Object.entries(
    ROLE_CAPABILITY_MAPPINGS,
  )) {
    const role = SYSTEM_ROLES[roleKey as keyof typeof SYSTEM_ROLES];
    for (const permKey of rolePermissions) {
      const permId = permissionEntries.get(permKey);
      if (!permId) continue;

      await database
        .insertInto("role_permissions")
        .values({
          role_id: role.id,
          permission_id: permId,
          effect: "allow",
        })
        .onConflict((conflict) =>
          conflict.columns(["role_id", "permission_id"]).doUpdateSet({
            effect: "allow",
          }),
        )
        .execute();
    }
  }

  // 5. Seed Menus (for UI sidebar)
  const menuList = Object.values(MENUS);
  const parentMenus = menuList.filter((m) => m.parentId === null);
  const childMenus = menuList.filter((m) => m.parentId !== null);

  for (const menu of [...parentMenus, ...childMenus]) {
    await database
      .insertInto("menus")
      .values({
        id: menu.id,
        parent_id: menu.parentId,
        label: menu.label,
        route_link: menu.routeLink,
        icon: menu.icon,
        expanded: menu.expanded,
        check_list: menu.checkList,
        is_both: menu.isBoth,
      })
      .onConflict((conflict) =>
        conflict.column("id").doUpdateSet({
          parent_id: menu.parentId,
          label: menu.label,
          route_link: menu.routeLink,
          icon: menu.icon,
          expanded: menu.expanded,
          check_list: menu.checkList,
          is_both: menu.isBoth,
          updated_at: new Date(),
        }),
      )
      .execute();
  }

  // 6. Seed Menu Permissions (for UI sidebar RBAC)
  for (const [roleKey, menuPerms] of Object.entries(ROLE_MENU_PERMISSIONS)) {
    const role = SYSTEM_ROLES[roleKey as keyof typeof SYSTEM_ROLES];
    for (const perm of menuPerms) {
      await database
        .insertInto("menu_permissions")
        .values({
          id: crypto.randomUUID(),
          role_id: role.id,
          menu_id: perm.menuId,
          can_create: perm.canCreate,
          can_read: perm.canRead,
          can_update: perm.canUpdate,
          can_delete: perm.canDelete,
        })
        .onConflict((conflict) =>
          conflict.columns(["role_id", "menu_id"]).doUpdateSet({
            can_create: perm.canCreate,
            can_read: perm.canRead,
            can_update: perm.canUpdate,
            can_delete: perm.canDelete,
            updated_at: new Date(),
          }),
        )
        .execute();
    }
  }

  console.info(
    `Seeded ${STANDARD_FEATURES.length} features, ${permissions.length} capability permissions, ${Object.keys(SYSTEM_ROLES).length} system roles, and ${Object.keys(MENUS).length} sidenav menus.`,
  );
}

/**
 * Adds the roles and permissions a production install needs. The migrations
 * only add the later permissions, so without this the first administrator of
 * a new academy may not even list courses. A database that has them is left
 * alone: seeding again would undo what an admin changed on a role.
 */
export async function seedMissingRolesAndPermissions(
  database: Kysely<Database>,
): Promise<boolean> {
  // All or nothing: half a seed would pass the check below next time.
  return await database.transaction().execute(async (transaction) => {
    // Two updates at once: the second waits here, then finds nothing missing.
    await sql`select pg_advisory_xact_lock(hashtext('veolms-rbac-seed'))`.execute(
      transaction,
    );
    const present = await transaction
      .selectFrom("permissions")
      .select("id")
      .where("permission_key", "=", "course.read")
      .executeTakeFirst();
    if (present) return false;
    await seedRolesAndPermissions(transaction);
    return true;
  });
}
