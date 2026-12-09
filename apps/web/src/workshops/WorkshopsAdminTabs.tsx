import type {
  WorkshopAdminListResponse,
  WorkshopAdminTab,
} from "@veolms/contracts";
import { SegmentTabs } from "./LivePageParts";

const TAB_LABELS: Record<WorkshopAdminTab, string> = {
  upcoming: "Upcoming",
  past: "Past",
  drafts: "Drafts",
  cancelled: "Cancelled",
  meetings: "Meetings",
};

export function WorkshopsAdminTabs({
  activeTab,
  onTabChange,
  counts,
  tabIds,
}: {
  activeTab: WorkshopAdminTab;
  onTabChange: (tab: WorkshopAdminTab) => void;
  counts: WorkshopAdminListResponse["counts"] | undefined;
  /** The tabs to offer; all of them when unset. */
  tabIds?: readonly WorkshopAdminTab[];
}) {
  const tabs = (tabIds ?? (Object.keys(TAB_LABELS) as WorkshopAdminTab[])).map(
    (id) => ({ id, label: TAB_LABELS[id], count: counts?.[id] }),
  );

  if (tabs.length < 2) return null;
  return (
    <div className="px-3 pt-3 sm:px-7 sm:pt-5">
      <SegmentTabs
        label="Workshop status"
        tabs={tabs}
        value={activeTab}
        onChange={onTabChange}
      />
    </div>
  );
}
