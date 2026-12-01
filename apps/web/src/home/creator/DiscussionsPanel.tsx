import { ChatCircleDotsIcon as ChatCircleDots } from "@phosphor-icons/react/ChatCircleDots";
import { lazy, Suspense } from "react";
import { useDashboardRecentDiscussions } from "../../services/learning-interactions";
import {
  DashboardDiscussionCardSkeletons,
  DashboardDiscussionRetryContent,
} from "../../workspace/DashboardDiscussionPreview";
import { DashboardPanel } from "./DashboardPanel";
import type { NavigateProps } from "./dashboardTypes";

// Asked for with the dashboard, and not waited for by it.
const previewCards =
  typeof window === "undefined"
    ? null
    : import("./DiscussionPreviewCards").catch(() => null);
const DiscussionPreviewCards = lazy(async () => ({
  default: ((await previewCards) ?? (await import("./DiscussionPreviewCards")))
    .DiscussionPreviewCards,
}));

export function DiscussionsPanel({
  onNavigatePage,
  isManualRefresh,
}: NavigateProps & { isManualRefresh: boolean }) {
  const {
    data: discussionsResponse,
    isLoading,
    isError,
    isFetching,
    refetch,
  } = useDashboardRecentDiscussions();
  const hasDiscussionData = discussionsResponse !== undefined;
  const showInitialLoading =
    isManualRefresh || (isLoading && !hasDiscussionData);
  const showInitialError = isError && !hasDiscussionData;
  const discussions = discussionsResponse?.items ?? [];

  return (
    <DashboardPanel
      className="creator-discussions-panel"
      icon={ChatCircleDots}
      title="Recent Discussions"
      action="Open discussions"
      onAction={() => onNavigatePage?.("Discussions")}
    >
      <div
        className="creator-discussion-list discussion-hub"
        data-dashboard-discussion-preview
        // Other people's: not kept on the device (dashboardSnapshot.ts).
        data-dashboard-private=""
        aria-busy={showInitialLoading || isFetching}
      >
        {showInitialLoading ? (
          <DashboardDiscussionCardSkeletons />
        ) : showInitialError ? (
          <div className="creator-discussion-state" role="alert">
            <DashboardDiscussionRetryContent
              title="Couldn't load discussions"
              message="Something went wrong while loading recent discussions."
              isRetrying={isFetching}
              onRetry={() => void refetch()}
            />
          </div>
        ) : discussions.length === 0 ? (
          <div className="creator-discussion-state" role="status">
            <strong>No discussions yet</strong>
            <small>Learner questions and comments will appear here.</small>
          </div>
        ) : (
          <Suspense fallback={<DashboardDiscussionCardSkeletons />}>
            <DiscussionPreviewCards
              items={discussions}
              onNavigatePage={onNavigatePage}
            />
          </Suspense>
        )}
      </div>
    </DashboardPanel>
  );
}
