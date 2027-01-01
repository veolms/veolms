import { SidePanel, type SidePanelStep } from "../components/SidePanel";
import {
  getRightPanelShortcutLabel,
  RIGHT_PANEL_SHORTCUT_ARIA,
} from "../keyboardShortcuts";
import type { NavigateTo } from "../routing/navigation";
import { useShortcutPlatform } from "../useShortcutPlatform";
import {
  DiscussionPanelContent,
  DiscussionPanelEmpty,
} from "./DiscussionWorkspacePanelContent";
import type { DiscussionWorkspaceCard } from "./discussions-workspace.adapter";

interface DiscussionWorkspacePanelProps {
  /** The discussion shown; none while the list has nothing to show. */
  card: DiscussionWorkspaceCard | null;
  /** What the open panel says when there is no discussion to show. */
  emptyMessage: string;
  /** Whether a discussion is open. */
  open: boolean;
  onReopen: () => void;
  destination: string | null;
  /** Whether the card's own text is being edited. */
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  onClose: () => void;
  onNavigatePage?: NavigateTo;
  onReport?: (card: DiscussionWorkspaceCard) => void;
  setNotice?: (message: string) => void;
  step?: SidePanelStep;
  courseThumbnail?: { url?: string | null; mediaId?: string | null };
}

/** Stands for the open panel when there is no discussion to show in it. */
const EMPTY_PANEL = "empty";

/** The discussion opened from the Discussions page, beside the list. */
export function DiscussionWorkspacePanel({
  card,
  emptyMessage,
  open,
  onReopen,
  onClose,
  onNavigatePage,
  step,
  ...content
}: DiscussionWorkspacePanelProps) {
  const shortcutLabel = getRightPanelShortcutLabel(useShortcutPlatform());
  return (
    <SidePanel
      itemId={open ? (card?.id ?? EMPTY_PANEL) : null}
      noun="discussion"
      storageKey="veolms-discussions-panel-width"
      onClose={onClose}
      onReopen={onReopen}
      reopenId={EMPTY_PANEL}
      shortcut={{ label: shortcutLabel, aria: RIGHT_PANEL_SHORTCUT_ARIA }}
      step={step}
    >
      {card ? (
        <DiscussionPanelContent
          {...content}
          card={card}
          onOpenInCourse={(path) => onNavigatePage?.(path, { exact: true })}
        />
      ) : (
        <DiscussionPanelEmpty message={emptyMessage} />
      )}
    </SidePanel>
  );
}
