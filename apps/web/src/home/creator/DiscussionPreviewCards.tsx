import type { WorkspaceDiscussionItem } from "@veolms/contracts";
import { adaptDiscussionWorkspaceItem } from "../../workspace/discussions-workspace.adapter";
import { DiscussionWorkspaceCard } from "../../workspace/DiscussionsWorkspace";
import type { NavigateProps } from "./dashboardTypes";

/**
 * The dashboard's recent discussions. A file of its own: the card brings
 * most of the Discussions page with it (its editor, menus and drawers, more
 * than half of what the dashboard downloaded), and the academy's numbers do
 * not wait for that.
 */
export function DiscussionPreviewCards({
  items,
  onNavigatePage,
}: NavigateProps & { items: readonly WorkspaceDiscussionItem[] }) {
  return items.map((item) => {
    const card = adaptDiscussionWorkspaceItem(item);
    return (
      <DiscussionWorkspaceCard
        key={`${card.itemType}:${card.id}`}
        card={card}
        onNavigatePage={onNavigatePage}
        variant="compact"
        expandable={false}
      />
    );
  });
}
