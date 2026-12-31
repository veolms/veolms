import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { ChartBarIcon as ChartBar } from "@phosphor-icons/react/ChartBar";
import { ToteIcon as Tote } from "@phosphor-icons/react/Tote";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import type { StudentListResponse } from "@veolms/contracts";

import { StatBoxes } from "../components/StatBoxes";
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
          ["Paid Learners", totals?.paidLearnersCount, Tote, "Orders"] as const,
        ]),
    ["Total Enrollments", totals?.totalEnrollmentsCount, BookOpen, "Courses"],
    ["Avg Completion", totals?.averageProgressPercent, ChartBar, "Analytics"],
  ] as const;
  return (
    <StatBoxes
      stats={stats.map(([label, value, icon, page]) => ({
        label,
        value:
          value !== undefined && page === "Analytics"
            ? `${value.toLocaleString()}%`
            : value,
        icon,
        color: getNavigationIconColor(page, sidebarPreferences),
      }))}
    />
  );
}
