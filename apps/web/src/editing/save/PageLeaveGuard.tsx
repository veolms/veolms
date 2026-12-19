import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { useEffect, useRef, useState } from "react";
import {
  useBlocker,
  useLocation,
  useNavigate,
  type Location,
} from "react-router";
import { useBeforeUnloadWarning } from "../../hooks/useBeforeUnloadWarning";
import { useEditorDrafts } from "../drafts";
import { isHistoryMove, useTabHistoryInternals } from "../history";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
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

/** The move the question stopped, to make again as the same kind. */
type StoppedMove =
  | { kind: "push" | "replace"; location: Location }
  | { kind: "pop"; delta: number };

/** React Router's place in the tab's history, kept in each entry. */
function historyIndex(): number | null {
  const state: unknown = window.history.state;
  if (typeof state !== "object" || state === null) return null;
  const idx = (state as { idx?: unknown }).idx;
  return typeof idx === "number" ? idx : null;
}

const OVERLAY_HISTORY_STATE_KEY = "__veolmsOverlayHistoryEntry";

function onOverlayEntry(): boolean {
  const state: unknown = window.history.state;
  return (
    typeof state === "object" &&
    state !== null &&
    OVERLAY_HISTORY_STATE_KEY in state
  );
}

/**
 * Runs `then` once the dialog's own Back entry is gone, so the move it
 * starts is not cancelled by that Back and leaves no stale stop behind.
 */
function afterOverlayEntryGone(then: () => void): void {
  if (!onOverlayEntry()) {
    then();
    return;
  }
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    window.removeEventListener("popstate", onPop);
    window.clearTimeout(fallback);
    window.setTimeout(then, 0);
  };
  const onPop = () => {
    if (!onOverlayEntry()) finish();
  };
  window.addEventListener("popstate", onPop);
  const fallback = window.setTimeout(finish, 1000);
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
  const navigate = useNavigate();
  const { pathname, key } = useLocation();

  // The page Leave was chosen on. The tab's own question stays off for it:
  // the page being left can stay on screen while the next one opens, and a
  // full load made then must not be asked about again.
  const [leavingFrom, setLeavingFrom] = useState<string | null>(null);
  useBeforeUnloadWarning(count > 0 && !reloading && leavingFrom !== pathname);

  // Leave (or a save that ends while asking) lets the stopped move through.
  const leavingRef = useRef(false);
  const stoppedRef = useRef<StoppedMove | null>(null);
  const indexRef = useRef<number | null>(null);
  useEffect(() => {
    // A new page: the next move away is asked about again.
    leavingRef.current = false;
  }, [pathname]);
  useEffect(() => {
    // Where this entry is, to make a stopped Back or Forward again.
    indexRef.current = historyIndex();
  }, [key]);

  const blocker = useBlocker(
    ({ currentLocation, nextLocation, historyAction }) => {
      if (leavingRef.current || (count === 0 && !uploading) || reloading)
        return false;
      if (samePage(currentLocation.pathname, nextLocation.pathname))
        return false;
      // Undo moving to its step's page: the person asked for that move. Not
      // for a running upload (they did not ask to stop it), and not when
      // the browser's Back or Forward lands on an entry Undo made earlier.
      if (
        !uploading &&
        historyAction !== "POP" &&
        isHistoryMove(nextLocation.state)
      )
        return false;
      if (historyAction === "POP") {
        const from = indexRef.current;
        const to = historyIndex();
        stoppedRef.current = {
          kind: "pop",
          delta: from !== null && to !== null && to !== from ? to - from : -1,
        };
      } else {
        stoppedRef.current = {
          kind: historyAction === "REPLACE" ? "replace" : "push",
          location: nextLocation,
        };
      }
      return true;
    },
  );
  const blocked = blocker.state === "blocked";

  useEffect(() => {
    if (blocked) leavingRef.current = false;
  }, [blocked]);

  /** Makes the stopped move again, as a move the blocker lets through. */
  const leave = () => {
    const stopped = stoppedRef.current;
    stoppedRef.current = null;
    leavingRef.current = true;
    setLeavingFrom(pathname);
    if (!stopped) return;
    if (stopped.kind === "pop") {
      void navigate(stopped.delta);
      return;
    }
    const { pathname: to, search, hash, state } = stopped.location;
    void navigate(
      { pathname: to, search, hash },
      { replace: stopped.kind === "replace", state },
    );
  };

  // A Save or Undo that finishes while the dialog is open lets the move go
  // on: the dialog closes, its Back entry goes, then the move is made.
  useEffect(() => {
    if (!blocked || count > 0 || uploading) return;
    leavingRef.current = true;
    blocker.reset?.();
    afterOverlayEntryGone(leave);
    // `leave` reads refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocked, blocker, count, uploading]);

  return (
    <ConfirmActionModal
      id="page-save-leave"
      isOpen={blocked}
      onClose={() => {
        // Stay: an Undo that wanted to move to another page does nothing.
        // Leave: that Undo is done when the page it asked for opens.
        if (!leavingRef.current) {
          history?.cancelAwaitingNavigation();
          stoppedRef.current = null;
          setLeavingFrom(null);
        }
        blocker.reset?.();
      }}
      // Runs after the dialog closed and its Back entry went.
      onConfirm={leave}
      closeOnConfirm
      onConfirmStart={() => {
        leavingRef.current = true;
        setLeavingFrom(pathname);
      }}
      icon={WarningCircle}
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
      cancelLabel="Stay"
      confirmLabel={uploading ? "Leave and stop the upload" : "Leave"}
      pendingLabel="Leave"
      tone="danger"
      emphasis="cancel"
    />
  );
}
