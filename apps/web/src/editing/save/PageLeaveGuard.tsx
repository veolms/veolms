import { useEditorDrafts } from "../drafts";
import { isHistoryMove, useTabHistoryInternals } from "../history";
import { LeaveGuard } from "../LeaveGuard";
import { usePageSave, usePageSaveReloading } from "./PageSaveProvider";

export interface PageLeaveGuardProps {
  /** True when moving between two views of the same editor page. */
  samePage: (from: string, to: string) => boolean;
  /**
   * A video is being sent: leaving stops it, so the question says so (a
   * router keeps only one leave question, so it is this one).
   */
  uploading?: boolean;
}

/**
 * Warns before leaving an editor page while changes or deletes wait for Save:
 * browser prompt on closing or reloading the tab, and an in-app modal on
 * route navigation (unless moving within the same editor page, or Undo
 * moving to the page of its step).
 */
export function PageLeaveGuard({
  samePage,
  uploading = false,
}: PageLeaveGuardProps) {
  const { count } = usePageSave();
  const cannotKeep = useEditorDrafts()?.unavailable ?? false;
  const reloading = usePageSaveReloading();
  const history = useTabHistoryInternals();

  return (
    <LeaveGuard
      id="page-save-leave"
      active={count > 0 || uploading}
      // A running upload has its own question for the tab.
      warnOnUnload={count > 0 && !reloading}
      allows={({ currentLocation, nextLocation, historyAction }) =>
        reloading ||
        samePage(currentLocation.pathname, nextLocation.pathname) ||
        // Undo moving to its step's page: the person asked for that move. Not
        // for a running upload (they did not ask to stop it), and not when
        // the browser's Back or Forward lands on an entry Undo made earlier.
        (!uploading &&
          historyAction !== "POP" &&
          isHistoryMove(nextLocation.state))
      }
      // Stay: an Undo that wanted to move to another page does nothing.
      // Leave: that Undo is done when the page it asked for opens.
      onStay={() => history?.cancelAwaitingNavigation()}
      alert={uploading}
      title={
        uploading ? "Leave while a video uploads?" : "Leave without saving?"
      }
      description={
        uploading
          ? "A video is still uploading. If you leave, it stops. Open the lesson again and choose the same file to carry on from where it stopped. Other changes on this page stay on this computer."
          : cannotKeep
            ? "You have unsaved changes, and this browser cannot keep them. Leave anyway?"
            : "You have unsaved changes. They stay on this computer, so you can come back to them. Leave anyway?"
      }
      confirmLabel={uploading ? "Leave and stop the upload" : undefined}
    />
  );
}
