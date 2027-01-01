import type { Permission } from "./permissions.ts";

export interface PermissionCatalogueEntry {
  key: Permission;
  label: string;
  help: string;
  /** Keys this one cannot work without. Ticking it ticks these too. */
  implies: readonly Permission[];
}

export interface PermissionCatalogueGroup {
  area: string;
  label: string;
  entries: readonly PermissionCatalogueEntry[];
}

function entry(
  key: Permission,
  label: string,
  help: string,
  implies: readonly Permission[] = [],
): PermissionCatalogueEntry {
  return { key, label, help, implies };
}

/**
 * Every permission, grouped the way the role editor shows them. Each key
 * belongs to exactly one group (checked by a test).
 */
export const permissionCatalogue: readonly PermissionCatalogueGroup[] = [
  {
    area: "courses",
    label: "Courses",
    entries: [
      entry(
        "course.read",
        "View courses",
        "See courses in the staff workspace, drafts included.",
      ),
      entry(
        "course.preview",
        "Preview courses",
        "Open a draft course as a learner would see it.",
        ["course.read"],
      ),
      entry(
        "learning.browse",
        "Learn every published course",
        "Watch and read every published course as a learner who has it, without buying it. Never drafts.",
      ),
      entry("course.create", "Create courses", "Start new courses.", [
        "course.read",
      ]),
      entry(
        "course.details.update",
        "Edit course details",
        "Change title, description, level and category.",
        ["course.read"],
      ),
      entry(
        "course.thumbnail.update",
        "Change course thumbnails",
        "Upload or replace a course's cover image.",
        ["course.read"],
      ),
      entry(
        "course.pricing.update",
        "Change course pricing",
        "Set prices, discounts and free access.",
        ["course.read"],
      ),
      entry(
        "course.curriculum.update",
        "Edit curriculum",
        "Add, move and remove sections.",
        ["course.read"],
      ),
      entry(
        "course.publish",
        "Publish courses",
        "Make a course visible to learners.",
        ["course.read"],
      ),
      entry(
        "course.unpublish",
        "Unpublish courses",
        "Hide a published course from learners.",
        ["course.read"],
      ),
      entry(
        "course.archive",
        "Archive courses",
        "Retire a course without deleting it.",
        ["course.read"],
      ),
      entry("course.delete", "Delete courses", "Move a course to the bin.", [
        "course.read",
      ]),
      entry(
        "course.restore",
        "Restore deleted courses",
        "Bring a course back from the bin.",
        ["course.read"],
      ),
    ],
  },
  {
    area: "lessons",
    label: "Lessons",
    entries: [
      entry(
        "lesson.read",
        "View lessons",
        "See every lesson, drafts included.",
        ["course.read"],
      ),
      entry("lesson.create", "Create lessons", "Add lessons to a course.", [
        "lesson.read",
      ]),
      entry(
        "lesson.details.update",
        "Edit lesson details",
        "Change a lesson's title and description.",
        ["lesson.read"],
      ),
      entry(
        "lesson.content.update",
        "Edit lesson content",
        "Write and change a lesson's text.",
        ["lesson.read"],
      ),
      entry(
        "lesson.video.update",
        "Change lesson videos",
        "Upload or replace a lesson's video.",
        ["lesson.read"],
      ),
      entry(
        "lesson.video.import_youtube",
        "Import lesson videos from YouTube",
        "Download a YouTube video the academy owns into a lesson.",
        ["lesson.video.update"],
      ),
      entry(
        "lesson.thumbnail.update",
        "Change lesson thumbnails",
        "Upload or replace a lesson's image.",
        ["lesson.read"],
      ),
      entry(
        "lesson.reorder",
        "Reorder lessons",
        "Move lessons within and between sections.",
        ["lesson.read"],
      ),
      entry(
        "lesson.publish",
        "Publish lessons",
        "Make a lesson visible to learners, or free to preview.",
        ["lesson.read"],
      ),
      entry(
        "lesson.delete",
        "Delete lessons",
        "Remove lessons from a course.",
        ["lesson.read"],
      ),
    ],
  },
  {
    area: "quizzes",
    label: "Quizzes",
    entries: [
      // The quiz screens list quizzes by course, so viewing them needs the
      // courses too.
      entry("quiz.read", "View quizzes", "See quizzes and their questions.", [
        "course.read",
      ]),
      entry("quiz.create", "Create quizzes", "Add new quizzes.", ["quiz.read"]),
      entry(
        "quiz.settings.update",
        "Edit quiz settings",
        "Change time limits, attempts and pricing.",
        ["quiz.read"],
      ),
      entry(
        "quiz.questions.manage",
        "Manage questions",
        "Add, edit and remove quiz questions.",
        ["quiz.read"],
      ),
      entry(
        "quiz.publish",
        "Publish quizzes",
        "Make a quiz available to learners.",
        ["quiz.read"],
      ),
      entry("quiz.delete", "Delete quizzes", "Remove quizzes.", ["quiz.read"]),
      entry(
        "submission.read",
        "View quiz and coding results",
        "See learners' quiz attempts and coding submissions, and their analytics.",
        ["quiz.read"],
      ),
    ],
  },
  {
    area: "coding",
    label: "Coding practice",
    entries: [
      entry(
        "coding.read",
        "View coding exercises",
        "See the exercise library, statements, tests and solutions.",
        ["course.read"],
      ),
      entry(
        "coding.manage",
        "Manage coding exercises",
        "Create, edit, publish and attach coding exercises to lessons. Instructors: their own courses.",
        ["coding.read"],
      ),
    ],
  },
  {
    area: "students",
    label: "Students",
    entries: [
      entry(
        "student.read",
        "View students",
        "Open the Students list and each student's details.",
      ),
      entry(
        "student.create",
        "Add students",
        "Create a student account by name and email; they sign in with a code.",
        ["student.read"],
      ),
      entry(
        "student.contact.update",
        "Edit student contact details",
        "Change a student's email or phone.",
        ["student.read"],
      ),
      entry(
        "student.deactivate",
        "Deactivate student accounts",
        "Close a student's account and restore it later. While closed they can't sign in.",
        ["student.read"],
      ),
      entry(
        "student.delete",
        "Delete students permanently",
        "Erase a student and their data for good. Payment records stay without their name.",
        ["student.read"],
      ),
      entry(
        "student.access.manage",
        "Manage course access",
        "Grant or remove a student's access to courses.",
        ["student.read"],
      ),
      entry(
        "enrollment.read",
        "View enrollments",
        "See who is enrolled in which course.",
      ),
      entry(
        "storage.read",
        "View student storage",
        "See how much space each student's files take, and their requests for more.",
      ),
      entry(
        "storage.manage",
        "Manage student storage",
        "Give students more space, set the default, and block or unblock uploads.",
        ["storage.read"],
      ),
    ],
  },
  {
    area: "discussions",
    label: "Discussions",
    entries: [
      entry(
        "discussion.read",
        "View discussions",
        "Read every course's discussions, everyone's threads included.",
      ),
      entry(
        "discussion.respond",
        "Answer learners",
        "Read and reply to learners' public questions and comments in every published course. Private notes stay private.",
      ),
      entry(
        "discussion.moderate",
        "Moderate discussions",
        "See hidden posts; hide, restore and delete posts; handle reports.",
        ["discussion.read"],
      ),
    ],
  },
  {
    area: "chat",
    label: "Chat",
    entries: [
      entry(
        "chat.moderate",
        "Moderate course groups",
        "Delete messages, mute or remove members, appoint helpers and change group settings. Instructors: their own courses.",
      ),
      entry(
        "chat.restrict_platform",
        "Restrict across all chats",
        "Mute or remove a learner from every group and private chat. Admins are notified.",
        ["chat.moderate"],
      ),
      entry(
        "chat.manage",
        "Manage chat",
        "Platform chat settings, team groups, every report (private chats included) and the moderation log.",
        ["chat.moderate", "chat.restrict_platform"],
      ),
    ],
  },
  {
    area: "support",
    label: "Support",
    entries: [
      entry(
        "support.read",
        "View reports and feedback",
        "Open Support: problems learners report and the feedback they send.",
      ),
      entry(
        "support.manage",
        "Answer reports and feedback",
        "Reply to learners, leave internal notes and change a report's status.",
        ["support.read"],
      ),
      entry(
        "whatsapp.answer",
        "Answer WhatsApp",
        "Read and answer the people who write to your WhatsApp number. Shows their mobile numbers.",
      ),
    ],
  },
  {
    area: "tasks",
    label: "Tasks",
    entries: [
      entry(
        "tasks.read",
        "View everyone's tasks",
        "Open Tasks and see every team member's tasks, not only your own.",
      ),
      entry(
        "tasks.manage",
        "Manage tasks",
        "Assign, forward and change any task, and see the team overview.",
        ["tasks.read"],
      ),
    ],
  },
  {
    area: "workshops",
    label: "Workshops",
    entries: [
      entry(
        "workshop.read",
        "View workshops",
        "Open Workshops: live sessions, who registered, and recordings.",
      ),
      entry(
        "workshop.manage",
        "Run workshops",
        "Create, schedule, publish and cancel workshops; attach recordings.",
        ["workshop.read"],
      ),
    ],
  },
  {
    area: "orders",
    label: "Orders and payments",
    entries: [
      entry(
        "billing.read",
        "View orders",
        "Open the Orders list, invoices and payment details.",
      ),
      entry(
        "billing.manage",
        "Manage orders",
        "Issue refunds and change orders.",
        ["billing.read"],
      ),
      entry(
        "refund.review",
        "Review refund requests",
        "Approve or reject refunds learners ask for.",
        ["billing.read"],
      ),
      entry(
        "payment.manual.verify",
        "Verify manual payments",
        "Confirm bank transfers and other offline payments.",
        ["billing.read"],
      ),
      entry(
        "payment.gateway.manage",
        "Manage payment gateway",
        "Connect and configure the payment provider.",
      ),
      entry(
        "bundle.manage",
        "Manage bundles",
        "Create and edit course bundles.",
        ["course.read"],
      ),
    ],
  },
  {
    area: "coupons",
    label: "Coupons",
    entries: [
      entry("coupon.read", "View coupons", "Open the Coupons list."),
      entry("coupon.manage", "Manage coupons", "Create and edit coupons.", [
        "coupon.read",
      ]),
      entry("coupon.delete", "Delete coupons", "Remove coupons.", [
        "coupon.read",
      ]),
    ],
  },
  {
    area: "certificates",
    label: "Certificates",
    entries: [
      entry(
        "certificate.issue",
        "View certificates",
        "See the certificates issued for a course and set the completion it asks for.",
        ["course.read"],
      ),
      entry(
        "certificate.revoke",
        "Revoke certificates",
        "Revoke a certificate, or restore one that was revoked.",
        ["certificate.issue"],
      ),
    ],
  },
  {
    area: "analytics",
    label: "Analytics",
    // One tick per tab of the Analytics page, so a role opens exactly the
    // tabs it is given.
    entries: [
      entry(
        "analytics.overview.read",
        "Overview tab",
        "The Overview tab, and the learner numbers on the Home dashboard.",
      ),
      entry(
        "analytics.revenue.read",
        "Revenue tab",
        "The Revenue tab, and money wherever analytics show it.",
      ),
      entry(
        "analytics.course.read",
        "Courses & Content tab",
        "How courses, lessons and quizzes perform.",
      ),
      // The tabs the advanced analytics plugin adds, where it is installed.
      entry(
        "analytics.learning.read",
        "Learning tab",
        "How learners progress through lessons and courses.",
      ),
      entry(
        "analytics.learners.read",
        "Learners tab",
        "Who is learning, how active they are, and who has drifted.",
      ),
      entry(
        "analytics.conversion.read",
        "Conversion tab",
        "How visitors become enrolled and paying learners.",
      ),
      entry(
        "analytics.delivery.read",
        "Data Delivery tab",
        "How much video and data the academy serves.",
      ),
      entry(
        "analytics.storage.read",
        "Storage tab",
        "How much storage the academy's media uses.",
      ),
      entry(
        "analytics.video_quality.read",
        "Video Quality tab",
        "Playback quality, buffering and errors learners see.",
      ),
    ],
  },
  {
    area: "platform",
    label: "Platform",
    entries: [
      entry(
        "category.manage",
        "Manage categories",
        "Create, rename and remove course categories.",
      ),
      entry(
        "platform.settings.read",
        "View platform settings",
        "Open the Platform page.",
      ),
      entry(
        "platform.settings.update",
        "Change platform settings",
        "Change security, invoice and other platform settings.",
        ["platform.settings.read"],
      ),
      entry(
        "platform.branding.update",
        "Change branding",
        "Change the academy's name, logo and colours.",
        ["platform.settings.read"],
      ),
      entry(
        "platform.homepage.update",
        "Edit home page",
        "Change what the public home page shows.",
        ["platform.settings.read"],
      ),
      entry(
        "link.manage",
        "Manage links",
        "Create, edit and remove short links on the site's own domain.",
      ),
      entry(
        "marketing.manage",
        "Send marketing emails",
        "Write and send emails to students, run automations and see their results.",
      ),
      entry(
        "webhook.manage",
        "Manage webhooks",
        "Send what happens in the academy, with students' names and contact details, to other tools such as Zapier.",
        ["platform.settings.read"],
      ),
    ],
  },
  {
    area: "team",
    label: "Team",
    entries: [
      entry("team.read", "View team", "See team members and invitations."),
      entry(
        "team.invite",
        "Invite people",
        "Invite or add people to the team by email.",
        ["team.read", "role.read"],
      ),
      entry(
        "team.remove",
        "Remove team members",
        "Take someone off the team.",
        ["team.read"],
      ),
      entry("role.read", "View roles", "See roles and what each one allows."),
      entry(
        "role.create",
        "Create roles",
        "Build new roles from permissions.",
        ["role.read"],
      ),
      entry(
        "role.update",
        "Edit roles",
        "Change a custom role's permissions.",
        ["role.read"],
      ),
      entry(
        "role.delete",
        "Delete roles",
        "Remove custom roles nobody holds.",
        ["role.read"],
      ),
      entry(
        "role.assign",
        "Assign roles",
        "Give or take away a member's roles.",
        ["role.read", "team.read"],
      ),
    ],
  },
];

/**
 * Keys kept for features not built yet (assignments, grading,
 * enrolling by hand, editing a member's details). Nothing checks them, so
 * the role editor leaves them out rather than offer a tick that does
 * nothing. They stay in `permissions`: the seed derives ids from position.
 */
export const reservedPermissions: readonly Permission[] = [
  "assignment.read",
  "assignment.create",
  "assignment.update",
  "assignment.publish",
  "assignment.delete",
  "submission.grade",
  "submission.grade.override",
  "enrollment.create",
  "enrollment.cancel",
  "team.update",
];

/** Every key the role editor offers, in catalogue order. */
export const cataloguePermissions: readonly Permission[] =
  permissionCatalogue.flatMap((group) => group.entries.map((item) => item.key));

const entriesByKey = new Map<Permission, PermissionCatalogueEntry>(
  permissionCatalogue.flatMap((group) =>
    group.entries.map((item) => [item.key, item] as const),
  ),
);

export function getPermissionCatalogueEntry(
  key: Permission,
): PermissionCatalogueEntry | undefined {
  return entriesByKey.get(key);
}

/** The keys plus everything they imply, followed transitively. */
export function withImpliedPermissions(
  keys: Iterable<Permission>,
): Set<Permission> {
  const result = new Set<Permission>();
  const pending = [...keys];
  while (pending.length > 0) {
    const key = pending.pop()!;
    if (result.has(key)) continue;
    result.add(key);
    pending.push(...(entriesByKey.get(key)?.implies ?? []));
  }
  return result;
}
