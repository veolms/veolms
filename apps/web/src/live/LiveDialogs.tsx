import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { XIcon as X } from "@phosphor-icons/react/X";

import { elevatedCardClasses } from "../components/ElevatedCard";
import { ThemedSelect } from "../ThemedSelect";
import { fieldClass, selectTriggerClass } from "../workshops/workshopHelpers";
import { deviceLabel, type LiveDeviceKind } from "./liveDevices";
import type { LiveRoomController } from "./liveRoomController";
import type { LiveLayout } from "./LiveStage";
import { ModalOverlay } from "../components/layers/ModalOverlay";

/**
 * A dialog over the class: the site's card, a dimmed call behind it.
 * Escape and a click outside close it; focus moves in and comes back.
 */
export function LiveModal({
  title,
  description,
  onClose,
  children,
  actions,
  wide = false,
}: {
  title: string;
  description?: ReactNode;
  onClose: () => void;
  children?: ReactNode;
  actions?: ReactNode;
  wide?: boolean;
}) {
  const titleId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    cardRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, [onClose]);
  return createPortal(
    <ModalOverlay
      padding="roomy"
      bottomBelow="sm"
      className="z-300 bg-black/55"
      onClick={onClose}
    >
      <div
        ref={cardRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        className={`${elevatedCardClasses} relative w-full p-6 text-(--text) outline-none ${wide ? "max-w-xl" : "max-w-md"}`}
      >
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute top-3 right-3 inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-(--muted) hover:bg-(--hover) hover:text-(--text)"
        >
          <X size={18} weight="bold" />
        </button>
        <h2 id={titleId} className="m-0 pr-10 text-lg font-semibold">
          {title}
        </h2>
        {description ? (
          <p className="m-0 mt-1.5 text-sm leading-normal text-(--muted)">
            {description}
          </p>
        ) : null}
        {children ? <div className="mt-5">{children}</div> : null}
        {actions ? (
          <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5">
            {actions}
          </div>
        ) : null}
      </div>
    </ModalOverlay>,
    document.body,
  );
}

const DEVICE_ROWS: { kind: LiveDeviceKind; label: string }[] = [
  { kind: "audioinput", label: "Microphone" },
  { kind: "audiooutput", label: "Speakers" },
  { kind: "videoinput", label: "Camera" },
];

/** One device picker: the site's select, with the device names. */
export function DeviceSelect({
  kind,
  devices,
  value,
  onChange,
  label,
  compact = false,
}: {
  kind: LiveDeviceKind;
  devices: MediaDeviceInfo[];
  value: string | undefined;
  onChange: (deviceId: string) => void;
  label: string;
  compact?: boolean;
}) {
  const options = devices.map(
    (device, index) => [device.deviceId, deviceLabel(device, index)] as const,
  );
  const empty = options.length === 0;
  const current =
    value && options.some(([id]) => id === value)
      ? value
      : (options[0]?.[0] ?? "none");
  return (
    <div className={`${fieldClass} flex w-full min-w-0 items-center`}>
      <ThemedSelect
        value={current}
        onValueChange={onChange}
        options={
          empty
            ? ([
                [
                  "none",
                  kind === "audiooutput"
                    ? "System default"
                    : `No ${label.toLowerCase()} found`,
                ],
              ] as const)
            : options
        }
        disabled={empty}
        ariaLabel={label}
        // Long device names stay on one line and end in an ellipsis.
        triggerClassName={`${selectTriggerClass} min-w-0 [&_.themed-select__trigger-value]:min-w-0 [&_.themed-select__trigger-value]:text-left [&_.themed-select__trigger-value>span]:truncate ${compact ? "text-[13px]" : ""}`}
      />
    </div>
  );
}

/** Settings → Audio and video: pick the mic, speakers and camera. */
export function LiveSettingsDialog({
  controller,
  onClose,
}: {
  controller: LiveRoomController;
  onClose: () => void;
}) {
  useEffect(() => {
    void controller.refreshDevices();
  }, [controller]);
  // Choosing speakers isn't supported by every browser (Safari, Firefox).
  const canPickSpeakers =
    typeof HTMLMediaElement !== "undefined" &&
    "setSinkId" in HTMLMediaElement.prototype;
  return (
    <LiveModal
      title="Audio and video"
      description="Your choice is remembered on this device."
      onClose={onClose}
    >
      <div className="grid gap-4">
        {DEVICE_ROWS.filter(
          (row) => row.kind !== "audiooutput" || canPickSpeakers,
        ).map((row) => (
          <label key={row.kind} className="grid gap-1.5">
            <span className="text-[13px] font-medium text-(--text-secondary)">
              {row.label}
            </span>
            <DeviceSelect
              kind={row.kind}
              label={row.label}
              devices={controller.devices[row.kind]}
              value={controller.activeDevice(row.kind)}
              onChange={(deviceId) =>
                void controller.switchDevice(row.kind, deviceId)
              }
            />
          </label>
        ))}
      </div>
    </LiveModal>
  );
}

const LAYOUTS: { value: LiveLayout; title: string; note: string }[] = [
  {
    value: "auto",
    title: "Auto (dynamic)",
    note: "Adjusts to who is talking and presenting",
  },
  { value: "tiled", title: "Tiled", note: "Up to 16 people in a grid" },
  {
    value: "spotlight",
    title: "Spotlight",
    note: "The presentation or the speaker fills the window",
  },
  {
    value: "sidebar",
    title: "Sidebar",
    note: "The presentation or speaker, with people at the side",
  },
];

/** More options → Change layout. */
export function LiveLayoutDialog({
  layout,
  onLayout,
  onClose,
}: {
  layout: LiveLayout;
  onLayout: (layout: LiveLayout) => void;
  onClose: () => void;
}) {
  return (
    <LiveModal
      title="Change layout"
      description="Only you see this layout. It's kept for your next class."
      onClose={onClose}
    >
      <div role="radiogroup" aria-label="Layout" className="grid gap-1">
        {LAYOUTS.map((option) => {
          const selected = option.value === layout;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onLayout(option.value)}
              className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                selected ? "bg-(--accent)/12" : "hover:bg-(--hover)"
              }`}
            >
              <span
                aria-hidden
                className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full border-2 ${
                  selected ? "border-(--accent)" : "border-(--muted)"
                }`}
              >
                {selected ? (
                  <span className="size-2.5 rounded-full bg-(--accent)" />
                ) : null}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">
                  {option.title}
                </span>
                <span className="block text-[12px] text-(--muted)">
                  {option.note}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </LiveModal>
  );
}

const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD_KEY = isMac ? "⌘" : "Ctrl";

export const LIVE_SHORTCUTS: [string, string][] = [
  [`${MOD_KEY} + D`, "Turn microphone on or off"],
  [`${MOD_KEY} + E`, "Turn camera on or off"],
  [`${MOD_KEY} + Alt + H`, "Raise or lower your hand"],
  [`${MOD_KEY} + Alt + C`, "Open or close chat"],
  [`${MOD_KEY} + Alt + P`, "Open or close people"],
];

export function LiveShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <LiveModal title="Keyboard shortcuts" onClose={onClose}>
      <dl className="m-0 grid gap-2.5">
        {LIVE_SHORTCUTS.map(([keys, what]) => (
          <div key={keys} className="flex items-center justify-between gap-4">
            <dt className="text-sm">{what}</dt>
            <dd className="m-0 rounded-md bg-(--surface-strong) px-2 py-1 font-mono text-[12px] text-(--text-secondary)">
              {keys}
            </dd>
          </div>
        ))}
      </dl>
    </LiveModal>
  );
}
