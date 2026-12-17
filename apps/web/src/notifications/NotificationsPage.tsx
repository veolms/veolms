import type { NavigateTo } from "../routing/navigation";
import { NotificationsPanel } from "./NotificationsPanel";

export interface NotificationsPageProps {
  onNavigatePage?: NavigateTo;
  onNavigateBack?: () => void;
  setNotice?: (message: string) => void;
}

/**
 * /notifications, for links from pushes and emails and a new tab: the same
 * panel the bell's drawer shows, as one card. The bell itself opens the
 * drawer.
 */
export function NotificationsPage({
  onNavigatePage,
  setNotice,
}: NotificationsPageProps) {
  return (
    <div
      className="mx-auto flex h-[calc(100dvh-8rem)] min-h-120 w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-(--border) bg-(--card-surface,var(--surface))"
      style={{ boxShadow: "var(--card-shadow)" }}
      aria-labelledby="notifications-panel-title"
    >
      <NotificationsPanel
        {...(onNavigatePage ? { onNavigate: onNavigatePage } : {})}
        {...(setNotice ? { setNotice } : {})}
      />
    </div>
  );
}
