/** What stands beside and under a lesson's row on a downloaded course. */

import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { PauseIcon as Pause } from "@phosphor-icons/react/Pause";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import type { LessonCardActionProps, OfflineLesson } from "@veolms/web-core";
import { CourseActionMenu, MenuAction } from "../courses/CourseActionMenu";
import { LESSON_CARD_ACTION_CLASS } from "../learning/lessonCardAction";
import { useWebContributions } from "../lib/web-contributions";
import { formatDeviceBytes, formatPercent, isFetching } from "./downloadText";

export interface LessonCopyActions {
  pause: (copy: OfflineLesson) => void;
  resume: (copy: OfflineLesson) => void;
  renew: (copy: OfflineLesson) => void;
  remove: (copy: OfflineLesson) => void;
}

/** The one thing that carries a stopped or expired copy on, if it needs it. */
function carryOn(copy: OfflineLesson, actions: LessonCopyActions) {
  if (copy.state === "paused" || copy.state === "failed")
    return { label: "Continue", run: () => actions.resume(copy) };
  if (copy.state === "expired")
    return { label: "Renew", run: () => actions.renew(copy) };
  return null;
}

const rowButtonClasses =
  "inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-1 text-[0.8rem] font-semibold text-(--accent-ink,var(--accent)) hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-default disabled:text-(--muted) disabled:no-underline disabled:opacity-60";

export function LessonCopyDetail({
  copy,
  title,
  online,
  actions,
}: {
  copy: OfflineLesson;
  /** The lesson's title, for the buttons' names. */
  title: string;
  online: boolean;
  actions: LessonCopyActions;
}) {
  if (isFetching(copy)) {
    const percent = formatPercent(copy.progress);
    return (
      <div className="flex min-w-0 items-center gap-3">
        <span className="shrink-0">
          {copy.state === "waiting" ? "Waiting" : "Downloading"} · {percent}
        </span>
        <span
          role="progressbar"
          aria-label={`Download of ${title}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(copy.progress * 100)}
          className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_12%,transparent)]"
        >
          <span
            className="block h-full rounded-full bg-(--accent)"
            style={{ width: percent }}
          />
        </span>
        <button
          type="button"
          className={rowButtonClasses}
          aria-label={`Pause the download of ${title}`}
          onClick={() => actions.pause(copy)}
        >
          <Pause size={14} weight="fill" aria-hidden="true" />
          Pause
        </button>
      </div>
    );
  }

  const next = carryOn(copy, actions);
  if (next) {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-x-3">
        <span className="min-w-0">
          {copy.status}
          {online ? "" : ` · ${next.label} needs the internet`}
        </span>
        <button
          type="button"
          className={rowButtonClasses}
          aria-label={`${next.label} ${title}`}
          disabled={!online}
          onClick={next.run}
        >
          <ArrowClockwise size={14} weight="bold" aria-hidden="true" />
          {next.label}
        </button>
      </div>
    );
  }

  return (
    <>
      {[
        "On this device",
        copy.quality,
        formatDeviceBytes(copy.bytes),
        copy.status,
      ]
        .filter(Boolean)
        .join(" · ")}
    </>
  );
}

export function LessonCopyMenu({
  copy,
  title,
  online,
  actions,
  open,
  onOpenChange,
}: {
  copy: OfflineLesson;
  title: string;
  online: boolean;
  actions: LessonCopyActions;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const next = carryOn(copy, actions);
  const closeThen = (action: () => void) => {
    onOpenChange(false);
    action();
  };
  return (
    <CourseActionMenu
      open={open}
      onOpenChange={onOpenChange}
      ariaLabel={`Download actions for ${title}`}
    >
      {isFetching(copy) ? (
        <MenuAction
          Icon={Pause}
          label="Pause"
          onClick={() => closeThen(() => actions.pause(copy))}
        />
      ) : null}
      {next ? (
        <MenuAction
          Icon={ArrowClockwise}
          label={next.label}
          description={online ? undefined : "Needs the internet"}
          disabled={!online}
          onClick={() => closeThen(next.run)}
        />
      ) : null}
      <MenuAction
        Icon={Trash}
        label="Remove download"
        destructive
        onClick={() => closeThen(() => actions.remove(copy))}
      />
    </CourseActionMenu>
  );
}

/**
 * A plugin's own button for a lesson not on this device (its download), as
 * the learning page's lesson list draws it.
 */
export function LessonPluginActions(
  props: Omit<LessonCardActionProps, "actionClassName" | "isActive">,
) {
  const { lessonCardActions } = useWebContributions();
  const actionProps: LessonCardActionProps = {
    ...props,
    isActive: false,
    actionClassName: LESSON_CARD_ACTION_CLASS,
  };
  return lessonCardActions.map(({ id, component: Action, menuItem }) => {
    if (Action) return <Action key={id} {...actionProps} />;
    const item = menuItem?.(actionProps);
    if (!item) return null;
    return (
      <button
        key={id}
        type="button"
        className={`${LESSON_CARD_ACTION_CLASS} border-0 bg-transparent text-(--text-secondary) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)`}
        aria-label={`${item.label}: ${props.lessonTitle}`}
        title={item.label}
        onClick={item.onSelect}
      >
        <item.icon size={18} />
      </button>
    );
  });
}
