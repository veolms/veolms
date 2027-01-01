import type { ReactNode } from "react";
import type { Icon } from "@phosphor-icons/react";
import { LESSON_EDITOR_HAIRLINE, type TileColour } from "./partIdentity";
import { SectionBar } from "./SectionBar";

/**
 * A named group of settings on a card: a `SectionBar` (tile, name, purpose
 * line), then its `SettingRow`s, lined up under the bar's name from 640px.
 * Groups stack with no box around them (spec 2.10).
 */
export function SettingGroup({
  colour,
  icon,
  title,
  purpose,
  children,
}: {
  colour: TileColour;
  icon: Icon;
  title: string;
  purpose: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <SectionBar colour={colour} icon={icon} title={title} purpose={purpose} />
      <div className="px-4.5 sm:pl-15.75">{children}</div>
    </div>
  );
}

/**
 * One setting on a line (spec 2.10, Settings): its name and the reason for
 * it on the left, the control on the right, a hairline above every row but
 * the first. Under 640px the control drops below the words.
 *
 * The name labels the control: pass `controlId` for a field the name can
 * point at; otherwise give the control (a radio group, a switch, a stepper)
 * the same name as its own label.
 */
export function SettingRow({
  name,
  reason,
  controlId,
  children,
}: {
  name: string;
  reason: ReactNode;
  controlId?: string;
  children: ReactNode;
}) {
  const nameClass =
    "block text-[calc(0.84375rem*var(--le-scale,1))] leading-snug font-semibold text-(--text)";
  return (
    <div
      className={`grid gap-2.5 border-t py-3.75 first:border-t-0 sm:grid-cols-[minmax(12rem,21.25rem)_minmax(0,28.75rem)] sm:items-center sm:gap-7 ${LESSON_EDITOR_HAIRLINE}`}
    >
      <div className="min-w-0">
        {controlId ? (
          <label htmlFor={controlId} className={nameClass}>
            {name}
          </label>
        ) : (
          <span className={nameClass}>{name}</span>
        )}
        <span className="mt-0.5 block text-[calc(0.78125rem*var(--le-scale,1))] leading-normal text-(--le-text-3)">
          {reason}
        </span>
      </div>
      <div className="flex min-w-0 items-center">{children}</div>
    </div>
  );
}
