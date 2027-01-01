import { useEffect, useId, useRef } from "react";
import { useBlocker } from "react-router";

import { Button } from "../components/Button";
import { useBeforeUnloadWarning } from "../hooks/useBeforeUnloadWarning";

/**
 * Leaving settings.json (a link, Escape, the Back button, or closing the tab)
 * with changes that are not applied asks first. The same question as the
 * course editor's StagedChangesLeaveGuard: not modal, so Apply or undoing the
 * edits answers it too.
 */
export function UnsavedSettingsGuard({ dirty }: { dirty: boolean }) {
  useBeforeUnloadWarning(dirty);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  const blocked = blocker.state === "blocked";
  const textId = useId();
  const stayRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (blocked && !dirty) blocker.proceed();
  }, [blocker, blocked, dirty]);

  useEffect(() => {
    if (!blocked) return;
    const active = document.activeElement;
    returnFocusRef.current = active instanceof HTMLElement ? active : null;
    stayRef.current?.focus();
  }, [blocked]);

  if (!blocked) return null;

  const stay = () => {
    blocker.reset();
    const back = returnFocusRef.current;
    returnFocusRef.current = null;
    if (back?.isConnected) requestAnimationFrame(() => back.focus());
  };

  return (
    <div
      role="alertdialog"
      aria-label="Leave without saving?"
      aria-describedby={textId}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        stay();
      }}
      className="mb-3 flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border border-[color-mix(in_srgb,var(--status-changes)_40%,transparent)] bg-(--surface) px-4 py-3 text-[0.86rem] text-(--text) shadow-(--card-shadow)"
    >
      <span id={textId} className="min-w-0 flex-1 basis-60">
        settings.json has changes that are not applied. If you leave, they are
        lost.
      </span>
      <span className="flex shrink-0 gap-2">
        <Button
          ref={stayRef}
          variant="quiet"
          onClick={stay}
          className="max-sm:h-11"
        >
          Stay
        </Button>
        <Button
          variant="danger"
          onClick={() => blocker.proceed()}
          className="max-sm:h-11"
        >
          Leave without saving
        </Button>
      </span>
    </div>
  );
}
