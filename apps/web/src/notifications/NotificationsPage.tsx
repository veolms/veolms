import type { NavigateTo } from "../routing/navigation";

export interface NotificationsPageProps {
  onNavigatePage?: NavigateTo;
  onNavigateBack?: () => void;
  setNotice?: (message: string) => void;
}

/**
 * /notifications has no page of its own: the shell swaps the address for
 * Home and opens the notifications drawer (see CoursesPage). This renders
 * nothing for the moment before that happens.
 */
export function NotificationsPage(_props: NotificationsPageProps) {
  return null;
}
