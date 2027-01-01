import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  useBlocker,
  useLocation,
  useNavigate,
  type BlockerFunction,
  type Location,
} from "react-router";
import { beneathBackEntry } from "../navigation/useBackDismiss";
import { useBeforeUnloadWarning } from "../hooks/useBeforeUnloadWarning";
import { ConfirmActionModal } from "../shell/ConfirmActionModal";

export interface LeaveGuardProps {
  id: string;
  /** Something would be lost: moves away are asked about. */
  active: boolean;
  /** Ask before the browser tab closes or reloads too; as `active` unless
   * told otherwise. */
  warnOnUnload?: boolean;
  /** A move that needs no question. */
  allows?: (move: Parameters<BlockerFunction>[0]) => boolean;
  /** The person chose to stay. */
  onStay?: () => void;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  /** Must be answered before going on: `alertdialog`. */
  alert?: boolean;
  /** Above what is being left, when that is a pop-up itself. */
  overlayClassName?: string;
}

/** The move the question stopped, to make again as the same kind. */
type StoppedMove =
  | { kind: "push" | "replace"; location: Location; from: string }
  | { kind: "pop"; index: number | null };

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
 * Asks before a move in the app, Back and Forward included, throws away what
 * was not saved. A router keeps one such question at a time, so draw only
 * one of these on a page.
 */
export function LeaveGuard({
  id,
  active,
  warnOnUnload = active,
  allows,
  onStay,
  title,
  description,
  confirmLabel = "Leave",
  alert = false,
  overlayClassName = "z-250",
}: LeaveGuardProps) {
  const navigate = useNavigate();
  const { pathname, search: query, key } = useLocation();

  // The page Leave was chosen on. The tab's own question stays off for it:
  // the page being left can stay on screen while the next one opens, and a
  // full load made then must not be asked about again.
  const [leavingFrom, setLeavingFrom] = useState<string | null>(null);
  useBeforeUnloadWarning(warnOnUnload && leavingFrom !== pathname);

  // Leave (or a save that ends while asking) lets the stopped move through.
  const leavingRef = useRef(false);
  const stoppedRef = useRef<StoppedMove | null>(null);
  const indexRef = useRef<number | null>(null);
  useEffect(() => {
    // A new page: the next move away is asked about again.
    leavingRef.current = false;
  }, [pathname]);
  useEffect(() => {
    // Where this entry is, to see when a stopped Back or Forward is undone.
    indexRef.current = historyIndex();
  }, [key]);

  const blocker = useBlocker((move) => {
    const { currentLocation, nextLocation, historyAction } = move;
    // A pop-up's own Back entry has this page's address: nothing is left.
    // Before `allows`, which may save and get ready to go.
    if (
      currentLocation.pathname === nextLocation.pathname &&
      currentLocation.search === nextLocation.search
    )
      return false;
    if (leavingRef.current || !active || allows?.(move)) return false;
    if (historyAction === "POP") {
      stoppedRef.current = { kind: "pop", index: historyIndex() };
    } else {
      stoppedRef.current = {
        kind: historyAction === "REPLACE" ? "replace" : "push",
        location: nextLocation,
        from: currentLocation.pathname + currentLocation.search,
      };
    }
    return true;
  });
  const blocked = blocker.state === "blocked";

  useEffect(() => {
    if (blocked) leavingRef.current = false;
  }, [blocked]);

  // The router drops its stop when another step arrives: a box closed by the
  // very press that moves takes its Back entry away a moment later. Neither
  // Stay nor Leave was chosen, so the move is made again, and asked about.
  useEffect(() => {
    const stopped = stoppedRef.current;
    if (blocked || !active || leavingRef.current) return;
    if (!stopped || stopped.kind === "pop" || stopped.from !== pathname + query)
      return;
    stoppedRef.current = null;
    const { pathname: to, search, hash, state } = stopped.location;
    void navigate(
      { pathname: to, search, hash },
      { replace: stopped.kind === "replace", state },
    );
  }, [blocked, active, pathname, query, navigate]);

  // The router undoes a stopped Back with a step forward, which takes a
  // moment. The dialog waits for it: its own Back entry, added before that
  // step, would wipe the page the person may choose to stay on.
  const [returned, setReturned] = useState(false);
  useEffect(() => {
    if (!blocked) return undefined;
    const show = () => setReturned(true);
    if (
      stoppedRef.current?.kind !== "pop" ||
      historyIndex() === indexRef.current
    ) {
      show();
      return () => setReturned(false);
    }
    window.addEventListener("popstate", show);
    const fallback = window.setTimeout(show, 1000);
    return () => {
      window.removeEventListener("popstate", show);
      window.clearTimeout(fallback);
      setReturned(false);
    };
  }, [blocked]);

  /** Makes the stopped move again, as a move the blocker lets through. */
  const leave = () => {
    const stopped = stoppedRef.current;
    stoppedRef.current = null;
    leavingRef.current = true;
    setLeavingFrom(pathname);
    if (!stopped) return;
    if (stopped.kind === "pop") {
      // Counted now, not when it was stopped: the panel under the dialog may
      // have its own Back entry again, or not yet. That is given back in a
      // frame asked for before this one.
      window.requestAnimationFrame(() => {
        const from = historyIndex();
        const to = stopped.index;
        void navigate(
          from !== null && to !== null && to !== from ? to - from : -1,
        );
      });
      return;
    }
    const { pathname: to, search, hash, state } = stopped.location;
    // The panel it was typed in can still be open, with its Back entry.
    beneathBackEntry(() => {
      void navigate(
        { pathname: to, search, hash },
        { replace: stopped.kind === "replace", state },
      );
    });
  };

  // A Save or Undo that finishes while the dialog is open lets the move go
  // on: the dialog closes, its Back entry goes, then the move is made.
  useEffect(() => {
    if (!blocked || !returned || active) return;
    leavingRef.current = true;
    blocker.reset?.();
    afterOverlayEntryGone(leave);
    // `leave` reads refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocked, returned, blocker, active]);

  return (
    <ConfirmActionModal
      id={id}
      isOpen={blocked && returned}
      onClose={() => {
        if (!leavingRef.current) {
          onStay?.();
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
      alert={alert}
      title={title}
      description={description}
      cancelLabel="Stay"
      confirmLabel={confirmLabel}
      pendingLabel="Leave"
      tone="danger"
      emphasis="cancel"
      overlayClassName={overlayClassName}
    />
  );
}
