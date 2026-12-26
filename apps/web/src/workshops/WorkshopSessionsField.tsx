import { useRef } from "react";
import type {
  LiveStreamMode,
  WorkshopSessionAdmin,
  WorkshopSessionDelivery,
} from "@veolms/contracts";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { Button } from "../components/Button";
import { ThemedDateTimePicker } from "../ThemedDateTimePicker";
import { ThemedSelect } from "../ThemedSelect";
import {
  dateFieldColours,
  DURATION_OPTIONS,
  durationMinutes,
  fieldClass,
  instantToWallValue,
  selectTriggerClass,
  sessionStateLabel,
  timeZoneOptions,
  wallValueToInstant,
} from "./workshopHelpers";
import { askFirst } from "../shell/askFirst";

/** A session as the form holds it: a wall-clock start in its own zone. */
export interface SessionDraft {
  key: string;
  id?: string;
  title: string;
  /** "YYYY-MM-DDTHH:mm" in `timeZone`. */
  startsWall: string;
  durationMinutes: number;
  timeZone: string;
  joinUrl: string;
  passcode: string;
  /** Our own live room, or a meeting link (Zoom, Meet…). */
  delivery: WorkshopSessionDelivery;
  /** Live seats for this session; "" = the school default. */
  liveSeatCap: string;
  /** How watchers get the class. */
  liveStreamMode: LiveStreamMode;
  /** Keep a replay: "yes" | "no". */
  liveRecord: "yes" | "no";
  state?: WorkshopSessionAdmin["state"];
}

const SEAT_CAP_OPTIONS: readonly [string, string][] = [
  ["", "Default"],
  ["10", "10 on the call"],
  ["25", "25 on the call"],
  ["50", "50 on the call"],
  ["100", "100 on the call"],
  ["150", "150 on the call"],
  ["200", "200 on the call"],
  ["300", "300 on the call"],
];

const STREAM_MODE_OPTIONS: readonly [LiveStreamMode, string][] = [
  ["low-delay", "Low delay · about 6 s"],
  ["standard", "Standard · about 20 s, costs less"],
];

const RECORD_OPTIONS: readonly ["yes" | "no", string][] = [
  ["yes", "Keep a replay"],
  ["no", "No replay · stream only while watched"],
];

function seatCapOptionsFor(value: string): readonly [string, string][] {
  return SEAT_CAP_OPTIONS.some(([known]) => known === value)
    ? SEAT_CAP_OPTIONS
    : [...SEAT_CAP_OPTIONS, [value, `${value} on the call`]];
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

/** Tomorrow 7 PM in the zone, as a wall value. */
function defaultStartWall(timeZone: string, after?: SessionDraft): string {
  if (after?.startsWall) {
    const previous = wallValueToInstant(after.startsWall, after.timeZone);
    if (previous) {
      const next = new Date(previous.getTime() + 24 * 60 * 60 * 1000);
      return instantToWallValue(next.toISOString(), timeZone);
    }
  }
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const wall = instantToWallValue(tomorrow.toISOString(), timeZone);
  return `${wall.slice(0, 10)}T${pad(19)}:00`;
}

export function newSessionDraft(
  timeZone: string,
  after?: SessionDraft,
): SessionDraft {
  return {
    key: crypto.randomUUID(),
    title: "",
    startsWall: defaultStartWall(timeZone, after),
    durationMinutes: after?.durationMinutes ?? 90,
    timeZone: after?.timeZone ?? timeZone,
    joinUrl: "",
    passcode: "",
    delivery: after?.delivery ?? "live",
    liveSeatCap: after?.liveSeatCap ?? "",
    liveStreamMode: after?.liveStreamMode ?? "low-delay",
    liveRecord: after?.liveRecord ?? "yes",
  };
}

export function sessionDraftFromAdmin(
  session: WorkshopSessionAdmin,
): SessionDraft {
  return {
    key: session.id,
    id: session.id,
    title: session.title ?? "",
    startsWall: instantToWallValue(session.startsAt, session.timeZone),
    durationMinutes: durationMinutes(session.startsAt, session.endsAt) || 90,
    timeZone: session.timeZone,
    joinUrl: session.joinUrl ?? "",
    passcode: session.passcode ?? "",
    delivery: session.delivery,
    liveSeatCap: session.liveSeatCap ? String(session.liveSeatCap) : "",
    liveStreamMode: session.liveStreamMode,
    liveRecord: session.liveRecord ? "yes" : "no",
    state: session.state,
  };
}

/** The instants a draft names, or null while its start is not a date. */
export function sessionDraftInstants(
  draft: SessionDraft,
): { startsAt: Date; endsAt: Date } | null {
  const startsAt = wallValueToInstant(draft.startsWall, draft.timeZone);
  if (!startsAt) return null;
  return {
    startsAt,
    endsAt: new Date(startsAt.getTime() + draft.durationMinutes * 60_000),
  };
}

function durationOptionsFor(minutes: number): readonly [string, string][] {
  const known = DURATION_OPTIONS.some(([value]) => Number(value) === minutes);
  return known
    ? DURATION_OPTIONS
    : [...DURATION_OPTIONS, [String(minutes), `${minutes} minutes`]];
}

function SmallLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-1.5 block text-xs font-semibold text-(--text-secondary,var(--muted))">
      {children}
    </span>
  );
}

export function WorkshopSessionsField({
  sessions,
  onChange,
  disabled = false,
  defaultTimeZone,
  stillSeen,
}: {
  sessions: SessionDraft[];
  onChange: (sessions: SessionDraft[]) => void;
  disabled?: boolean;
  defaultTimeZone: string;
  /** What learners still see for a session whose new time waits for Save. */
  stillSeen?: (session: SessionDraft) => string | null;
}) {
  const zones = timeZoneOptions();

  // Read after a question, when the list may have changed.
  const latest = useRef(sessions);
  latest.current = sessions;
  const remove = (key: string) =>
    onChange(latest.current.filter((session) => session.key !== key));
  const update = (key: string, patch: Partial<SessionDraft>) =>
    onChange(
      sessions.map((session) =>
        session.key === key ? { ...session, ...patch } : session,
      ),
    );

  return (
    <div className="grid gap-4">
      {sessions.length === 0 ? (
        <p className="text-[13px] text-(--muted)">Add at least one session.</p>
      ) : null}

      {sessions.map((session, index) => {
        const instants = sessionDraftInstants(session);
        const seen = stillSeen?.(session);
        return (
          <div
            key={session.key}
            className="grid gap-3 rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_40%,transparent)] p-3.5 @md:p-4"
          >
            {sessions.length > 1 ? (
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-(--accent)/12 text-[11px] font-bold text-(--accent-ink,var(--accent))">
                    {index + 1}
                  </span>
                  <input
                    type="text"
                    value={session.title}
                    onChange={(event) =>
                      update(session.key, { title: event.target.value })
                    }
                    placeholder={`Day ${index + 1}`}
                    maxLength={160}
                    disabled={disabled}
                    aria-label={`Session ${index + 1} title`}
                    className="h-9 w-full min-w-0 rounded-lg border-0 bg-transparent px-1 text-sm font-semibold text-(--text) outline-none placeholder:font-normal placeholder:text-(--muted) focus:bg-[color-mix(in_srgb,var(--text)_5%,transparent)]"
                  />
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {session.state ? (
                    <span className="hidden rounded-full bg-(--canvas) px-2 py-0.5 text-[11px] font-semibold text-(--muted) @md:inline-flex">
                      {sessionStateLabel(session.state)}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      // Not saved yet: nothing anyone could lose.
                      if (!session.id) remove(session.key);
                      else
                        askFirst(
                          {
                            title: `Remove ${session.title.trim() || `Day ${index + 1}`}?`,
                            description:
                              "The session goes from the workshop, with its recording if it has one.",
                            confirmLabel: "Remove session",
                          },
                          () => remove(session.key),
                        );
                    }}
                    disabled={disabled}
                    aria-label={`Remove session ${index + 1}`}
                    className="inline-flex size-9 items-center justify-center rounded-lg text-(--muted) hover:bg-rose-500/10 hover:text-rose-500 cursor-pointer disabled:opacity-50"
                  >
                    <Trash size={17} />
                  </button>
                </div>
              </div>
            ) : null}

            <div className="grid gap-3 @md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <div className="min-w-0">
                <SmallLabel>Starts</SmallLabel>
                <ThemedDateTimePicker
                  id={`session-${session.key}-starts`}
                  value={session.startsWall}
                  onChange={(value) =>
                    update(session.key, { startsWall: value })
                  }
                  disabled={disabled}
                  ariaLabel={`Session ${index + 1} start`}
                  placeholder="Date and time"
                  className="w-full"
                  triggerClassName={dateFieldColours}
                />
                {seen ? (
                  <p className="m-0 mt-1.5 text-[13px] text-amber-500">
                    Learners still see {seen}
                  </p>
                ) : null}
              </div>
              <div className="min-w-0">
                <SmallLabel>Duration</SmallLabel>
                <div className={`${fieldClass} flex w-full items-center`}>
                  <ThemedSelect
                    id={`session-${session.key}-duration`}
                    value={String(session.durationMinutes)}
                    onValueChange={(value) =>
                      update(session.key, { durationMinutes: Number(value) })
                    }
                    options={durationOptionsFor(session.durationMinutes)}
                    disabled={disabled}
                    ariaLabel={`Session ${index + 1} duration`}
                    triggerClassName={selectTriggerClass}
                  />
                </div>
              </div>
            </div>
            {instants ? null : (
              <p className="-mt-1 text-[12px] text-rose-500">
                Pick a start date and time.
              </p>
            )}

            <details className="group/more">
              <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[12.5px] font-semibold text-(--muted) hover:text-(--text) [&::-webkit-details-marker]:hidden">
                <CaretRight
                  size={12}
                  weight="bold"
                  className="transition-transform group-open/more:rotate-90"
                />
                More
                <span className="font-normal">
                  {" · "}
                  {session.timeZone.replace(/_/g, " ")}
                  {session.delivery === "external" ? " · Outside link" : ""}
                </span>
              </summary>
              <div className="mt-3 grid gap-3 @sm:grid-cols-2">
                <div className="min-w-0">
                  <SmallLabel>Time zone</SmallLabel>
                  <div className={`${fieldClass} flex w-full items-center`}>
                    <ThemedSelect
                      id={`session-${session.key}-zone`}
                      value={session.timeZone}
                      onValueChange={(value) =>
                        update(session.key, { timeZone: value })
                      }
                      options={zones}
                      searchable
                      searchPlaceholder="Search time zones"
                      defaultLimit={8}
                      disabled={disabled}
                      ariaLabel={`Session ${index + 1} time zone`}
                      triggerClassName={selectTriggerClass}
                    />
                  </div>
                </div>
                {session.delivery === "live" ? (
                  <>
                    <div className="min-w-0">
                      <SmallLabel>On camera</SmallLabel>
                      <div className={`${fieldClass} flex w-full items-center`}>
                        <ThemedSelect
                          id={`session-${session.key}-seats`}
                          value={session.liveSeatCap}
                          onValueChange={(value) =>
                            update(session.key, { liveSeatCap: value })
                          }
                          options={seatCapOptionsFor(session.liveSeatCap)}
                          disabled={disabled}
                          ariaLabel={`Session ${index + 1} seats on the call`}
                          triggerClassName={selectTriggerClass}
                        />
                      </div>
                    </div>
                    <div className="min-w-0">
                      <SmallLabel>Others watch with</SmallLabel>
                      <div className={`${fieldClass} flex w-full items-center`}>
                        <ThemedSelect
                          id={`session-${session.key}-stream`}
                          value={session.liveStreamMode}
                          onValueChange={(value) =>
                            update(session.key, { liveStreamMode: value })
                          }
                          options={STREAM_MODE_OPTIONS}
                          disabled={disabled}
                          ariaLabel={`Session ${index + 1}: watchers' delay`}
                          triggerClassName={selectTriggerClass}
                        />
                      </div>
                    </div>
                    <div className="min-w-0">
                      <SmallLabel>Replay</SmallLabel>
                      <div className={`${fieldClass} flex w-full items-center`}>
                        <ThemedSelect
                          id={`session-${session.key}-record`}
                          value={session.liveRecord}
                          onValueChange={(value) =>
                            update(session.key, { liveRecord: value })
                          }
                          options={RECORD_OPTIONS}
                          disabled={disabled}
                          ariaLabel={`Session ${index + 1}: replay`}
                          triggerClassName={selectTriggerClass}
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="min-w-0">
                      <SmallLabel>Outside meeting link</SmallLabel>
                      <div
                        className={`${fieldClass} flex w-full items-center gap-2`}
                      >
                        <VideoCamera
                          size={16}
                          className="shrink-0 text-(--muted)"
                        />
                        <input
                          type="url"
                          value={session.joinUrl}
                          onChange={(event) =>
                            update(session.key, { joinUrl: event.target.value })
                          }
                          placeholder="https://…"
                          maxLength={2048}
                          disabled={disabled}
                          aria-label={`Session ${index + 1} meeting link`}
                          className="w-full min-w-0 border-0 bg-transparent outline-none"
                        />
                      </div>
                    </div>
                    <div className="min-w-0">
                      <SmallLabel>Passcode</SmallLabel>
                      <input
                        type="text"
                        value={session.passcode}
                        onChange={(event) =>
                          update(session.key, { passcode: event.target.value })
                        }
                        placeholder="Optional"
                        maxLength={64}
                        disabled={disabled}
                        aria-label={`Session ${index + 1} passcode`}
                        className={`${fieldClass} w-full`}
                      />
                    </div>
                  </>
                )}
              </div>
              <label className="mt-3 flex cursor-pointer items-center gap-2 text-[12.5px] text-(--muted)">
                <input
                  type="checkbox"
                  checked={session.delivery === "external"}
                  onChange={(event) =>
                    update(session.key, {
                      delivery: event.target.checked ? "external" : "live",
                    })
                  }
                  disabled={disabled}
                  className="size-4 accent-(--accent)"
                />
                Use an outside link (Zoom, Meet…) instead
              </label>
            </details>
          </div>
        );
      })}

      <div>
        <Button
          variant="quiet"
          elevation="flat"
          disabled={disabled || sessions.length >= 30}
          onClick={() =>
            onChange([
              ...sessions,
              newSessionDraft(defaultTimeZone, sessions[sessions.length - 1]),
            ])
          }
        >
          <Plus size={16} weight="bold" />
          {sessions.length === 0 ? "Add a session" : "Add a day"}
        </Button>
      </div>
    </div>
  );
}
