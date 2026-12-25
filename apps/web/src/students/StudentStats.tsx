import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { ChartBarIcon as ChartBar } from "@phosphor-icons/react/ChartBar";
import { ShoppingBagIcon as ShoppingBag } from "@phosphor-icons/react/ShoppingBag";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import type { StudentListResponse } from "@veolms/contracts";

import { getNavigationIconColor } from "../shell/navigation";
import type { SidebarPreferences } from "../settings/settingsPreferences";

/**
 * The four numbers on top, each with the icon and colour its page has in the
 * left menu. They are of every student this person may see, whatever is
 * searched or filtered.
 */
export function StudentStats({
  totals,
  sidebarPreferences,
}: {
  totals: StudentListResponse["totals"];
  sidebarPreferences?: SidebarPreferences | null;
}) {
  const stats = [
    ["Total Learners", totals?.learnersCount, Users, "Students"],
    // Only for who may see payments: the server sends it to nobody else.
    ...(totals && totals.paidLearnersCount === undefined
      ? []
      : [
          [
            "Paid Learners",
            totals?.paidLearnersCount,
            ShoppingBag,
            "Orders",
          ] as const,
        ]),
    ["Total Enrollments", totals?.totalEnrollmentsCount, BookOpen, "Courses"],
    ["Avg Completion", totals?.averageProgressPercent, ChartBar, "Analytics"],
  ] as const;
  return (
    // A phone has one box cut in four; wider, four boxes (three without
    // payments).
    <dl
      className={`m-0 mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-2xl bg-[color-mix(in_srgb,var(--text)_8%,transparent)] @min-[640px]/students-page:gap-3 @min-[640px]/students-page:overflow-visible @min-[640px]/students-page:rounded-none @min-[640px]/students-page:bg-transparent ${stats.length === 4 ? "@min-[640px]/students-page:grid-cols-4" : "@min-[640px]/students-page:grid-cols-3"}`}
    >
      {stats.map(([label, value, StatIcon, page], index) => (
        <div
          key={label}
          className={`grid grid-cols-[auto_minmax(0,1fr)] content-center items-center gap-x-2 bg-(--card-surface) px-3.5 py-3 @min-[640px]/students-page:h-18 @min-[640px]/students-page:gap-x-3.5 @min-[640px]/students-page:rounded-2xl @min-[640px]/students-page:px-4 ${stats.length === 3 && index === 2 ? "col-span-2 @min-[640px]/students-page:col-span-1" : ""}`}
        >
          <span
            aria-hidden="true"
            style={{
              color: getNavigationIconColor(page, sidebarPreferences),
            }}
            className="grid place-items-center @min-[640px]/students-page:row-span-2 @min-[640px]/students-page:size-9 @min-[640px]/students-page:rounded-full @min-[640px]/students-page:bg-(--surface-strong)"
          >
            <StatIcon size={18} weight="fill" />
          </span>
          <dt className="truncate text-xs/4 font-medium text-(--muted)">
            {label}
          </dt>
          <dd className="col-span-2 m-0 mt-1 text-[1.35rem]/7 font-bold tracking-[-0.03em] text-(--text) @min-[640px]/students-page:col-span-1 @min-[640px]/students-page:mt-0">
            {value === undefined ? (
              <span className="opacity-40">–</span>
            ) : (
              <>
                {value.toLocaleString()}
                {page === "Analytics" ? "%" : ""}
              </>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
