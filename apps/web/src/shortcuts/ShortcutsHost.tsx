import { lazy, Suspense, useEffect, useState } from "react";
import { isModalOpen } from "../components/layers/useModalLayer";
import { isEditingShortcutTarget } from "../keyboardShortcuts";
import { shortcutPlaceOf, type ShortcutPlace } from "./shortcutGroups";

const ShortcutsDialog = lazy(() =>
  import("./ShortcutsDialog").then((module) => ({
    default: module.ShortcutsDialog,
  })),
);

/** A quiz's answers are radio buttons and checkboxes: nothing is typed there. */
const isTyping = (target: EventTarget | null) =>
  isEditingShortcutTarget(target) &&
  !(
    target instanceof HTMLInputElement &&
    /^(radio|checkbox)$/u.test(target.type)
  );

/**
 * Shift + ? opens the list of keyboard shortcuts on every page. Chats opens
 * it itself (useChatShortcuts), from its menu and settings too.
 */
export function ShortcutsHost() {
  const [open, setOpen] = useState<{ place: ShortcutPlace | null } | null>(
    null,
  );
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "?" ||
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        isTyping(event.target) ||
        // The list would open unseen, behind a full-screen video.
        (document.fullscreenElement &&
          document.fullscreenElement !== document.documentElement) ||
        // The coding page is a full-screen layer, but a page to the learner.
        isModalOpen("[data-coding-page]")
      )
        return;
      const place = shortcutPlaceOf(location.pathname, location.search);
      if (place === "chat") return;
      event.preventDefault();
      setOpen({ place });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return open ? (
    <Suspense fallback={null}>
      <ShortcutsDialog place={open.place} onClose={() => setOpen(null)} />
    </Suspense>
  ) : null;
}
