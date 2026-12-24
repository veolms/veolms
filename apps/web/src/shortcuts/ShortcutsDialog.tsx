import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ModalOverlay } from "../components/layers/ModalOverlay";
import { sidebarNumberKeysNeedAlt } from "../keyboardShortcuts";
import { useBackDismiss } from "../navigation/useBackDismiss";
import { readLearningPreferences } from "../settings/settingsPreferences";
import { useShortcutPlatform } from "../useShortcutPlatform";
import {
  shortcutColumns,
  type ShortcutGroup,
  type ShortcutPlace,
} from "./shortcutGroups";

const LINE = "border-[color-mix(in_srgb,var(--text)_22%,transparent)]";

function Keys({ keys, mac }: { keys: string; mac: boolean }) {
  const label = (key: string) =>
    key === "Mod" ? (mac ? "⌘" : "Ctrl") : key === "Alt" && mac ? "⌥" : key;
  return (
    <span className="flex shrink-0 items-center gap-1">
      {keys.split("|").map((press, index) => (
        <Fragment key={press}>
          {index > 0 ? (
            <span className="px-0.5 text-[0.78rem] text-(--muted)">or</span>
          ) : null}
          {press.split("+").map((key) =>
            key === "Hold" ? (
              <span key={key} className="text-[0.8rem] text-(--muted)">
                Hold
              </span>
            ) : (
              <kbd
                key={key}
                className={`inline-flex h-6 min-w-[18px] items-center justify-center rounded-md border border-solid ${LINE} bg-[color-mix(in_srgb,var(--text)_4%,transparent)] px-1.5 font-sans text-[0.75rem] whitespace-nowrap text-(--text)`}
              >
                {label(key)}
              </kbd>
            ),
          )}
        </Fragment>
      ))}
    </span>
  );
}

function Group({
  group,
  here,
  mac,
}: {
  group: ShortcutGroup;
  here: boolean;
  mac: boolean;
}) {
  return (
    <section className="mb-6">
      <h3 className="m-0 mb-2 text-[0.9375rem] font-semibold text-(--text)">
        {group.title}
        {here ? (
          <span className="ml-2 text-[0.8125rem] font-normal text-(--muted)">
            You are here
          </span>
        ) : null}
      </h3>
      <ul className="m-0 grid list-none gap-[7px] p-0">
        {group.items.map(([what, keys]) => (
          <li
            key={what}
            className="flex items-center justify-between gap-4 text-[0.88rem] text-(--text-secondary)"
          >
            <span>{what}</span>
            <Keys keys={keys} mac={mac} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** All keyboard shortcuts of the app, those of the page you are on first. */
export function ShortcutsDialog({
  place,
  onClose,
}: {
  place: ShortcutPlace | null;
  onClose: () => void;
}) {
  const mac = useShortcutPlatform() === "mac";
  // As it was when the list opened: a lesson or a quiz behind it decides.
  const [columns] = useState(() =>
    shortcutColumns(
      place,
      sidebarNumberKeysNeedAlt(),
      readLearningPreferences().numberKeysSeekVideo,
    ),
  );
  const listRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const pressedBeside = useRef(false);
  useBackDismiss({ open: true, onDismiss: onClose });
  useEffect(() => {
    const before = document.activeElement;
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
  }, []);
  // While the list is open the keys are its own: trying one of them must not
  // act on the page behind.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      event.stopPropagation();
      if (event.key === "Escape") onClose();
      if (event.key !== "Tab") return;
      event.preventDefault();
      const onClosing = document.activeElement === closeRef.current;
      (onClosing ? listRef : closeRef).current?.focus();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return createPortal(
    <ModalOverlay
      className="z-[1200] bg-black/50"
      // Selecting text and letting go outside the card is not a click beside it.
      onPointerDown={(event) => {
        pressedBeside.current = event.target === event.currentTarget;
      }}
      onClick={() => {
        if (pressedBeside.current) onClose();
      }}
      data-video-player-shortcuts-off=""
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        className="flex max-h-[calc(100dvh-120px)] w-full max-w-[900px] flex-col rounded-2xl bg-(--surface) p-6 text-(--text) shadow-[0_24px_60px_rgb(0_0_0/0.45)]"
      >
        <h2 className="m-0 mb-4 shrink-0 text-lg font-semibold">
          Keyboard shortcuts
        </h2>
        <div
          ref={listRef}
          // Arrow keys scroll the list once it has the keyboard.
          tabIndex={0}
          role="group"
          aria-label="All shortcuts"
          className="grid min-h-0 items-start gap-x-10 overflow-y-auto overscroll-contain pr-3 [scrollbar-gutter:stable] [scrollbar-width:thin] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) md:grid-cols-2"
        >
          {columns.map((groups) => (
            <div key={groups[0]!.id}>
              {groups.map((group) => (
                <Group
                  key={group.id}
                  group={group}
                  here={group.id === place}
                  mac={mac}
                />
              ))}
            </div>
          ))}
        </div>
        <div className="mt-4 flex shrink-0 justify-end">
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            className={`h-10 cursor-pointer rounded-full border border-solid ${LINE} bg-transparent px-5 font-semibold text-(--accent-ink,var(--accent)) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)`}
          >
            Close
          </button>
        </div>
      </div>
    </ModalOverlay>,
    document.body,
  );
}
