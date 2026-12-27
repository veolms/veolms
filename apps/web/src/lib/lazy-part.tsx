import { lazy, useEffect, type ComponentType } from "react";
import { createPortal } from "react-dom";

import { Button } from "../components/Button";
import { ModalOverlay } from "../components/layers/ModalOverlay";
import { useBackDismiss } from "../navigation/useBackDismiss";
import { isChunkLoadError, noteNewBuild } from "./chunk-reload";

/**
 * `lazy` for an optional part of a page (a picker, a side panel, a card over
 * the page). After a release its file may be gone; the part then says so in
 * its own place (`NotLoaded`). Thrown on, the error screen took the whole
 * page, with the lesson and whatever was being written.
 */
export function lazyPart<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  NotLoaded: ComponentType<Props>,
) {
  return lazy(async () => {
    try {
      return { default: await load() };
    } catch (error) {
      if (!isChunkLoadError(error)) throw error;
      // The new build is taken at the next harmless moment.
      noteNewBuild();
      return { default: NotLoaded };
    }
  });
}

const NOT_LOADED_TEXT =
  "This could not be loaded. Reload the page when you are ready, then try again.";

/** The words in the place of a picker inside its own box. */
export function PartNotLoadedNotice() {
  return (
    <p
      role="alert"
      className="w-[min(20rem,calc(100vw-2rem))] p-4 text-sm text-(--muted)"
    >
      {NOT_LOADED_TEXT}
    </p>
  );
}

/** The same, for a part that would have opened over the page. */
export function PartNotLoadedDialog({ onClose }: { onClose: () => void }) {
  useBackDismiss({ open: true, onDismiss: onClose });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  // On the body: a phone's lesson column is transformed, and would size and
  // place a fixed overlay by itself.
  return createPortal(
    <ModalOverlay tone="page" onClick={onClose}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label="Could not load"
        onClick={(event) => event.stopPropagation()}
        className="grid w-full max-w-sm justify-items-end gap-4 rounded-[16px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-(--surface) p-5 text-(--text)"
      >
        <p className="text-sm">{NOT_LOADED_TEXT}</p>
        <Button variant="quiet" autoFocus onClick={onClose}>
          Close
        </Button>
      </div>
    </ModalOverlay>,
    document.body,
  );
}
