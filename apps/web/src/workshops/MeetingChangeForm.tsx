import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import type { Meeting, UpdateMeetingRequest } from "@veolms/contracts";
import { useEffect, useRef, useState } from "react";

import { Button } from "../components/Button";
import { UnsavedPanelGuard } from "../components/SidePanel";
import { MONTH_NAMES, ThemedDateTimePicker } from "../ThemedDateTimePicker";
import { ThemedSelect } from "../ThemedSelect";
import { getApiError } from "../lib/api-error";
import { useMeeting, useUpdateMeeting } from "../services/workshops";
import { ConfirmActionModal } from "../shell/ConfirmActionModal";
import { PeopleChips } from "./MeetingPeopleChips";
import { useNow } from "./useNow";
import {
  dateFieldColours,
  DURATION_OPTIONS,
  browserTimeZone,
  durationMinutes,
  fieldClass,
  instantToWallValue,
  selectTriggerClass,
  wallValueToInstant,
} from "./workshopHelpers";

const labelClass = "text-[0.8125rem] font-semibold text-(--text)";

/** "24 Dec, 19:36", from a picker value ("2026-12-24T19:36"). */
function shortWhen(wall: string): string {
  const [date = "", time = ""] = wall.split("T");
  const [, month, day] = date.split("-").map(Number);
  return `${day} ${MONTH_NAMES[(month ?? 1) - 1]}, ${time}`;
}

/**
 * Name, time, length and guests of a meeting. Nothing is saved before the
 * button, and one save is one request, so a guest hears of it once. A
 * meeting that has started has no time to change.
 */
export function MeetingChangeForm({
  meeting,
  onDone,
}: {
  meeting: Meeting;
  onDone: () => void;
}) {
  const zone = browserTimeZone();
  const session = meeting.workshop.sessions.find(
    (item) => item.id === meeting.sessionId,
  )!;
  // Read anew each time: what is not touched here follows the meeting.
  const initial = {
    title: meeting.workshop.title,
    startsAt: instantToWallValue(session.startsAt, zone),
    duration: String(durationMinutes(session.startsAt, session.endsAt)),
  };
  const now = useNow(5_000);
  const started =
    session.liveState === "live" || Date.parse(session.startsAt) <= now;
  const [typed, setTyped] = useState<Partial<typeof initial>>({});
  const { title, startsAt, duration } = { ...initial, ...typed };
  /** Put back to what the meeting has, it is no longer a change. */
  const type = (part: keyof typeof initial, value: string) =>
    setTyped(({ [part]: _before, ...others }) =>
      value === initial[part] ? others : { ...others, [part]: value },
    );
  const [removed, setRemoved] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const update = useUpdateMeeting();
  const savedRef = useRef(false);
  const [askingToLeave, setAskingToLeave] = useState(false);

  // The button says how many are told: ask again who the guests are.
  const { refetch } = useMeeting(meeting.workshop.id);
  useEffect(() => {
    void refetch();
  }, [refetch]);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const guests = meeting.invitees.filter(
    (person) => !removed.includes(person.userId),
  );
  const told = guests.filter((person) => !person.declined).length;
  const newStart = !started && startsAt !== initial.startsAt;
  const newLength = !started && duration !== initial.duration;
  const timeLost =
    started &&
    !update.isPending &&
    (startsAt !== initial.startsAt || duration !== initial.duration);
  const newTitle = title.trim() !== initial.title;
  const changed = newTitle || newStart || newLength || removed.length > 0;
  const tells = (newStart || newLength) && told > 0;
  const guestWord = told === 1 ? "guest" : "guests";

  const message = !changed
    ? "Nothing has changed yet."
    : !tells
      ? "Nobody gets a message about this."
      : `${
          told < guests.length
            ? `${told} ${guestWord}`
            : told === 1
              ? "The guest"
              : `The ${told} guests`
        } ${told === 1 ? "gets" : "get"} one message with the new ${
          newStart ? "time" : "duration"
        }${told < guests.length ? "; those not going aren't told" : ""}.`;

  const save = () => {
    setError(null);
    const payload: UpdateMeetingRequest = {};
    if (!title.trim()) {
      setError("Give the meeting a name.");
      return;
    }
    if (newTitle) payload.title = title.trim();
    if (newStart) {
      const instant = wallValueToInstant(startsAt, zone);
      if (!instant) {
        setError("Pick a date and time.");
        return;
      }
      payload.startsAt = instant.toISOString();
    }
    if (newLength) payload.durationMinutes = Number(duration);
    if (removed.length > 0) payload.removeUserIds = removed;
    update.mutate(
      { meetingId: meeting.workshop.id, payload },
      {
        onSuccess: () => {
          savedRef.current = true;
          onDone();
        },
        onError: (failure) => {
          setError(getApiError(failure).message || "Couldn't save it.");
          // It may have been refused because the meeting has just started.
          void refetch();
        },
      },
    );
  };

  return (
    <>
      <UnsavedPanelGuard
        // A save goes on when the meeting starts and its time no longer counts.
        unsaved={changed || update.isPending}
        allows={() => savedRef.current}
        {...(update.isPending
          ? {
              title: "Still saving",
              description:
                "Leaving does not stop it: the change may still be saved and the guests told.",
            }
          : {})}
      />
      {/* Cancel stays on this page, so the guard above never sees it. */}
      <ConfirmActionModal
        id="meeting-change-unsaved"
        isOpen={askingToLeave}
        onClose={() => setAskingToLeave(false)}
        onConfirm={onDone}
        closeOnConfirm
        icon={WarningCircle}
        title="Leave without saving?"
        description="Your changes to this meeting are not saved yet. If you leave, they are lost."
        cancelLabel="Stay"
        confirmLabel="Leave"
        pendingLabel="Leave"
        tone="danger"
        emphasis="cancel"
        overlayClassName="z-250"
      />
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-4 overflow-x-hidden overflow-y-auto p-5">
        <h2
          ref={heading}
          tabIndex={-1}
          className="m-0 text-lg font-bold tracking-tight text-(--text) outline-none"
        >
          Change meeting
        </h2>
        <label className="grid gap-2">
          <span className={labelClass}>Name</span>
          <input
            className={`${fieldClass} w-full`}
            value={title}
            onChange={(event) => type("title", event.target.value)}
            // A space at its end is no change to keep.
            onBlur={() => type("title", title.trim())}
            disabled={update.isPending}
            maxLength={160}
          />
        </label>
        {started ? null : (
          <>
            <div className="grid gap-2">
              <label htmlFor="meeting-change-starts" className={labelClass}>
                Starts
              </label>
              <ThemedDateTimePicker
                id="meeting-change-starts"
                value={startsAt}
                onChange={(value) => type("startsAt", value)}
                disabled={update.isPending}
                ariaLabel="Starts"
                placeholder="Date and time"
                className="w-full"
                triggerClassName={`${dateFieldColours} h-11 rounded-xl! text-sm!`}
              />
              {newStart && meeting.invitees.length > 0 ? (
                <p className="m-0 text-[0.8125rem] text-(--muted)">
                  {meeting.invitees.length === 1
                    ? "Your guest still sees"
                    : "Guests still see"}{" "}
                  {shortWhen(initial.startsAt)}
                </p>
              ) : null}
            </div>
            <div className="grid gap-2">
              <span className={labelClass}>Duration</span>
              <div className={`${fieldClass} flex w-full items-center`}>
                <ThemedSelect
                  id="meeting-change-duration"
                  value={duration}
                  onValueChange={(value) => type("duration", value)}
                  disabled={update.isPending}
                  options={
                    DURATION_OPTIONS.some(
                      ([value]) => value === initial.duration,
                    )
                      ? DURATION_OPTIONS
                      : [
                          ...DURATION_OPTIONS,
                          [initial.duration, `${initial.duration} minutes`],
                        ]
                  }
                  ariaLabel="Duration"
                  triggerClassName={selectTriggerClass}
                />
              </div>
            </div>
          </>
        )}
        {guests.length > 0 ? (
          <div className="grid gap-2">
            <span className={labelClass}>Guests</span>
            <PeopleChips
              people={guests}
              disabled={update.isPending}
              onRemove={(userId) =>
                setRemoved((current) => [...current, userId])
              }
            />
          </div>
        ) : null}
        {error || timeLost ? (
          <p className="m-0 text-[0.82rem] text-rose-500" role="alert">
            {error ?? "This meeting has started, so its time can't change."}
          </p>
        ) : null}
      </div>
      <div className="grid shrink-0 gap-3 border-0 border-t border-solid border-[color-mix(in_srgb,var(--text)_12%,transparent)] px-5 pt-3.5 pb-4">
        <p className="m-0 text-[0.8125rem] text-(--muted)" role="status">
          {message}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="quiet"
            elevation="flat"
            className="bg-transparent! px-2.5! hover:bg-(--hover)!"
            onClick={() => (changed ? setAskingToLeave(true) : onDone())}
            disabled={update.isPending}
          >
            Cancel
          </Button>
          <Button onClick={save} disabled={!changed || update.isPending}>
            {update.isPending
              ? "Saving…"
              : tells
                ? `Save and tell ${told} ${guestWord}`
                : "Save"}
          </Button>
        </div>
      </div>
    </>
  );
}
