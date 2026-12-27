import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import type { LiveStreamMode } from "@veolms/contracts";
import { useId, useRef, useState } from "react";

import { Button } from "../components/Button";
import { askFirst } from "../shell/askFirst";
import { TaskMenu } from "../tasks/TaskMenu";
import { taskFieldClasses } from "../tasks/taskStyles";
import { ThemedDateTimePicker } from "../ThemedDateTimePicker";
import { ThemedSelect } from "../ThemedSelect";
import {
  FieldError,
  fieldLabelClasses,
  panelCardClasses,
  PickButton,
  SwitchLine,
} from "./LivePanelParts";
import type { WorkshopProblem } from "./workshopFormValues";
import {
  dateFieldColours,
  DURATION_OPTIONS,
  formatDuration,
  selectTriggerClass,
  timeZoneOptions,
} from "./workshopHelpers";
import { newSessionDraft, type SessionDraft } from "./workshopSessionDrafts";

const SEATS = ["10", "25", "50", "100", "150", "200", "300"];
const DELAYS: Record<LiveStreamMode, string> = {
  "low-delay": "6 seconds behind",
  standard: "20 seconds behind",
};
const seatsLabel = (seats: string) =>
  seats ? `Up to ${seats} people` : "The usual number";
const grey = "shrink-0 text-(--muted)";

/** "India time" */
function zoneName(timeZone: string): string {
  if (timeZone === "UTC") return "UTC";
  const name = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longGeneric",
  })
    .formatToParts(new Date())
    .find((part) => part.type === "timeZoneName")?.value;
  return (name ?? timeZone.replace(/_/gu, " ")).replace(
    /(?: Standard)? Time$/u,
    " time",
  );
}

/** The days of a workshop, each with its time, length and room. */
export function WorkshopDaysField({
  sessions,
  onChange,
  defaultTimeZone,
  stillSeen,
  problem,
}: {
  sessions: SessionDraft[];
  onChange: (sessions: SessionDraft[]) => void;
  defaultTimeZone: string;
  /** What learners see until it is saved, for a day with a new time. */
  stillSeen: (session: SessionDraft) => string | null;
  problem: WorkshopProblem | null;
}) {
  // Read after a question, when the list may have changed.
  const latest = useRef(sessions);
  latest.current = sessions;
  const remove = (key: string) =>
    onChange(latest.current.filter((session) => session.key !== key));

  return (
    <>
      {sessions.map((session, index) => (
        <DayBox
          key={session.key}
          session={session}
          number={index + 1}
          only={sessions.length === 1}
          stillSeen={stillSeen(session)}
          error={
            problem?.field === `day-${session.key}` ? problem.message : null
          }
          onChange={(patch) =>
            onChange(
              sessions.map((one) =>
                one.key === session.key ? { ...one, ...patch } : one,
              ),
            )
          }
          onRemove={() => {
            // Not saved yet: nothing anyone could lose.
            if (!session.id) return remove(session.key);
            askFirst(
              {
                title: `Remove ${session.title.trim() || `day ${index + 1}`}?`,
                description:
                  "Once you save, it goes from the workshop, with its recording if it has one.",
                confirmLabel: "Remove day",
              },
              () => remove(session.key),
            );
          }}
        />
      ))}
      <Button
        variant="quiet"
        motion="static"
        elevation="flat"
        className="h-10.5! w-full rounded-xl! text-sm! font-semibold!"
        disabled={sessions.length >= 30}
        onClick={() =>
          onChange([
            ...sessions,
            newSessionDraft(defaultTimeZone, sessions.at(-1)),
          ])
        }
      >
        <Plus size={16} aria-hidden="true" />
        Add a day
      </Button>
    </>
  );
}

function DayBox({
  session,
  number,
  only,
  stillSeen,
  error,
  onChange,
  onRemove,
}: {
  session: SessionDraft;
  number: number;
  only: boolean;
  stillSeen: string | null;
  error: string | null;
  onChange: (patch: Partial<SessionDraft>) => void;
  onRemove: () => void;
}) {
  const [opened, setMore] = useState(false);
  const outside = session.delivery === "external";
  // What is wrong may stand under "More".
  const more = opened || (outside && error !== null);
  const id = useId();
  const minutes = String(session.durationMinutes);
  const lengths = DURATION_OPTIONS.some(([value]) => value === minutes)
    ? DURATION_OPTIONS
    : [
        ...DURATION_OPTIONS,
        [minutes, formatDuration(session.durationMinutes)] as const,
      ];
  const length = lengths.find(([value]) => value === minutes)![1];
  const name = only ? "" : ` of day ${number}`;
  const seats = SEATS.includes(session.liveSeatCap)
    ? ["", ...SEATS]
    : ["", ...SEATS, ...(session.liveSeatCap ? [session.liveSeatCap] : [])];

  return (
    <div
      role="group"
      aria-label={only ? "When" : `Day ${number}`}
      data-field={`day-${session.key}`}
      className={`grid gap-3.5 p-3.5 ${panelCardClasses}`}
    >
      {only ? null : (
        <div className="-mt-1 flex items-center gap-3">
          <span className="shrink-0 text-sm font-bold text-(--text)">
            Day {number}
          </span>
          <input
            value={session.title}
            onChange={(event) => onChange({ title: event.target.value })}
            placeholder="Name it (optional)"
            aria-label={`Name of day ${number}`}
            maxLength={160}
            className="h-10 min-w-0 flex-1 rounded-lg border-0 bg-transparent px-1.5 text-base! text-(--text) outline-none placeholder:text-(--muted) focus-visible:ring-2 focus-visible:ring-(--accent) min-[781px]:text-sm!"
          />
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove day ${number}`}
            title="Remove this day"
            className="-mr-2 grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--danger) focus-visible:outline-2 focus-visible:outline-(--accent)"
          >
            <Trash size={17} aria-hidden="true" />
          </button>
        </div>
      )}
      <div className="grid gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor={`${id}-start`} className={fieldLabelClasses}>
            Starts
          </label>
          <FieldError>{error}</FieldError>
        </div>
        <ThemedDateTimePicker
          id={`${id}-start`}
          value={session.startsWall}
          onChange={(startsWall) => onChange({ startsWall })}
          ariaLabel={`Start${name}`}
          placeholder="Day and time"
          className="w-full"
          triggerClassName={`${dateFieldColours} h-11 rounded-xl! text-sm!`}
        />
        {stillSeen ? (
          <p className="m-0 text-[0.8125rem] text-(--muted)">
            Learners still see {stillSeen}
          </p>
        ) : null}
      </div>
      <div className="grid gap-1.5">
        <span className={fieldLabelClasses}>Length</span>
        <TaskMenu
          heading="How long is it?"
          value={minutes}
          options={lengths.map(([value, label]) => ({ value, label }))}
          onPick={(value) => onChange({ durationMinutes: Number(value) })}
          trigger={
            <PickButton
              label={`Length${name}: ${length}`}
              icon={<Clock size={18} aria-hidden="true" className={grey} />}
            >
              {length}
            </PickButton>
          }
        />
      </div>
      <button
        type="button"
        aria-expanded={more}
        onClick={() => setMore(!more)}
        className="-my-1 flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent p-0 text-left text-sm! font-semibold! text-(--text-secondary) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
      >
        <CaretRight
          size={14}
          aria-hidden="true"
          className={`shrink-0 transition-transform motion-reduce:transition-none ${more ? "rotate-90" : ""}`}
        />
        <span className="shrink-0">
          {more ? "Less for this day" : "More for this day"}
        </span>
        {more ? null : (
          <span className="min-w-0 flex-1 truncate text-right text-[0.8125rem] font-normal text-(--muted)">
            {zoneName(session.timeZone)}
            {outside ? ", outside link" : ""}
          </span>
        )}
      </button>
      {more ? (
        <>
          <div className="grid gap-1.5">
            <span className={fieldLabelClasses}>Time zone</span>
            <div className={`${taskFieldClasses} flex items-center`}>
              <ThemedSelect
                value={session.timeZone}
                onValueChange={(timeZone) => onChange({ timeZone })}
                options={timeZoneOptions()}
                searchable
                searchPlaceholder="Search time zones"
                defaultLimit={8}
                ariaLabel={`Time zone${name}`}
                triggerClassName={selectTriggerClass}
              />
            </div>
          </div>
          <SwitchLine
            label="Use an outside link"
            line="Zoom, Meet or another room instead of ours."
            checked={outside}
            onChange={(on) => onChange({ delivery: on ? "external" : "live" })}
          />
          {outside ? (
            <>
              <label className="grid gap-1.5">
                <span className={fieldLabelClasses}>Meeting link</span>
                <input
                  type="url"
                  value={session.joinUrl}
                  onChange={(event) =>
                    onChange({ joinUrl: event.target.value })
                  }
                  placeholder="https://"
                  maxLength={2048}
                  className={taskFieldClasses}
                />
              </label>
              <label className="grid gap-1.5">
                <span className={fieldLabelClasses}>Passcode (optional)</span>
                <input
                  value={session.passcode}
                  onChange={(event) =>
                    onChange({ passcode: event.target.value })
                  }
                  maxLength={64}
                  autoComplete="off"
                  className={taskFieldClasses}
                />
              </label>
            </>
          ) : (
            <>
              <div className="grid gap-1.5">
                <span className={fieldLabelClasses}>On camera</span>
                <TaskMenu
                  heading="Up to how many on camera?"
                  value={session.liveSeatCap}
                  options={seats.map((value) => ({
                    value,
                    label: seatsLabel(value),
                  }))}
                  onPick={(liveSeatCap) => onChange({ liveSeatCap })}
                  trigger={
                    <PickButton
                      label={`On camera${name}: ${seatsLabel(session.liveSeatCap)}`}
                      icon={
                        <VideoCamera
                          size={18}
                          aria-hidden="true"
                          className={grey}
                        />
                      }
                    >
                      {seatsLabel(session.liveSeatCap)}
                    </PickButton>
                  }
                />
              </div>
              <div className="grid gap-1.5">
                <span className={fieldLabelClasses}>
                  Everybody else watches
                </span>
                <TaskMenu
                  heading="How far behind?"
                  value={session.liveStreamMode}
                  options={[
                    { value: "low-delay", label: DELAYS["low-delay"] },
                    {
                      value: "standard",
                      label: DELAYS.standard,
                      note: "Costs less",
                    },
                  ]}
                  onPick={(liveStreamMode) => onChange({ liveStreamMode })}
                  trigger={
                    <PickButton
                      label={`Everybody else watches${name}: ${DELAYS[session.liveStreamMode]}`}
                      icon={
                        <Eye size={18} aria-hidden="true" className={grey} />
                      }
                    >
                      {DELAYS[session.liveStreamMode]}
                    </PickButton>
                  }
                />
              </div>
              <SwitchLine
                label="Keep a recording"
                checked={session.liveRecord === "yes"}
                onChange={(on) => onChange({ liveRecord: on ? "yes" : "no" })}
              />
            </>
          )}
        </>
      ) : null}
    </div>
  );
}
