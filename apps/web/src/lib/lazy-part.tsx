import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import { Button } from "../components/Button";
import { ModalOverlay } from "../components/layers/ModalOverlay";
import { isChunkLoadError, noteNewBuild } from "./chunk-reload";
import { isOffline, testConnection } from "./connection";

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

/** What to tell the person who tapped something whose files did not come. */
export async function whyNotLoaded(
  error: unknown,
  needsInternet: string,
): Promise<string> {
  if (!isOffline()) await testConnection();
  if (isOffline()) return needsInternet;
  if (isChunkLoadError(error)) noteNewBuild();
  else console.error(error);
  return NOT_LOADED_TEXT;
}

/** What was loaded once is drawn at once the next time. */
const loadedParts = new WeakSet<() => Promise<unknown>>();

/**
 * A part of the shell that opens on a tap: drawn once `load` has brought its
 * files. Without them it says why and is to be closed, and the next tap asks
 * again. A bare `lazy()` took the whole app down, and stayed failed.
 */
export function PartOnTap({
  open,
  load,
  needsInternet,
  onNotLoaded,
  children,
}: {
  open: boolean;
  load: () => Promise<unknown>;
  /** Said when it could not be loaded for want of internet. */
  needsInternet: string;
  onNotLoaded: (message: string) => void;
  children: ReactNode;
}) {
  const [loaded, setLoaded] = useState(() => loadedParts.has(load));
  const notLoaded = useEffectEvent(onNotLoaded);
  useEffect(() => {
    if (!open || loaded) return undefined;
    let closed = false;
    load().then(
      () => {
        loadedParts.add(load);
        if (!closed) setLoaded(true);
      },
      async (error: unknown) => {
        const message = await whyNotLoaded(error, needsInternet);
        if (!closed) notLoaded(message);
      },
    );
    return () => {
      closed = true;
    };
  }, [open, loaded, load, needsInternet]);
  return loaded ? <Suspense fallback={null}>{children}</Suspense> : null;
}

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
  // On the body: a phone's lesson column is transformed, and would size and
  // place a fixed overlay by itself.
  return createPortal(
    <ModalOverlay tone="page" onClose={onClose}>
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
