import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import type { Meeting, UpdateMeetingRequest } from "@veolms/contracts";
import { useState } from "react";

import { getApiError } from "../lib/api-error";
import { useUpdateMeeting } from "../services/workshops";
import { ConfirmActionModal } from "../shell/ConfirmActionModal";
import { TaskMenu } from "../tasks/TaskMenu";
import { taskFieldClasses } from "../tasks/taskStyles";
import { MONTH_NAMES, ThemedDateTimePicker } from "../ThemedDateTimePicker";
import {
  fieldLabelClasses,
  PickButton,
  WindowButtons,
  type SayDone,
} from "./LivePanelParts";
import { useNow } from "./useNow";
import {
  browserTimeZone,
  dateFieldColours,
  DURATION_OPTIONS,
  durationMinutes,
  instantToWallValue,
  wallValueToInstant,
} from "./workshopHelpers";

/** "24 Dec, 19:36", from a picker value ("2026-12-24T19:36"). */
function shortWhen(wall: string): string {
  const [date = "", time = ""] = wall.split("T");
  const [, month, day] = date.split("-").map(Number);
  return `${day} ${MONTH_NAMES[(month ?? 1) - 1]}, ${time}`;
}

/**
 * A meeting's new name, time and length, while they are typed. Kept outside
 * the window, so shutting it loses nothing. One save is one request, so a
 * guest hears of it once. A meeting that has started has no time to change.
 */
export function useMeetingChange(
  meeting: Meeting,
  { refetch, say }: { refetch: () => void; say: SayDone },
) {
  const zone = browserTimeZone();
  const session = meeting.workshop.sessions.find(
    (item) => item.id === meeting.sessionId,
  );
  // Read anew each time: what is not touched here follows the meeting.
  const initial = {
    title: meeting.workshop.title,
    startsAt: session ? instantToWallValue(session.startsAt, zone) : "",
    duration: session
      ? String(durationMinutes(session.startsAt, session.endsAt))
      : "",
  };
  const now = useNow(5_000);
  const started =
    !session ||
    session.liveState === "live" ||
    Date.parse(session.startsAt) <= now;
  const [typed, setTyped] = useState<Partial<typeof initial>>({});
  const [error, setError] = useState<string | null>(null);
  const update = useUpdateMeeting();
  const values = { ...initial, ...typed };

  const guests = meeting.invitees;
  const told = guests.filter((person) => !person.declined).length;
  const newStart = !started && values.startsAt !== initial.startsAt;
  const newLength = !started && values.duration !== initial.duration;
  const newTitle = values.title.trim() !== initial.title;
  const changed = newTitle || newStart || newLength;
  const tells = (newStart || newLength) && told > 0;

  return {
    initial,
    values,
    started,
    /** Put back to what the meeting has, it is no longer a change. */
    type: (part: keyof typeof initial, value: string) =>
      setTyped(({ [part]: _before, ...others }) =>
        value === initial[part] ? others : { ...others, [part]: value },
      ),
    drop: () => {
      setTyped({});
      setError(null);
    },
    changed,
    pending: update.isPending,
    error:
      error ??
      (started &&
      !update.isPending &&
      (values.startsAt !== initial.startsAt ||
        values.duration !== initial.duration)
        ? "This meeting has started, so its time can't change."
        : null),
    message: !changed
      ? started
        ? "It has started, so its time cannot change."
        : "Nothing has changed yet."
      : !tells
        ? "Nobody gets a message about this."
        : `${
            told < guests.length
              ? `${told} ${told === 1 ? "guest" : "guests"}`
              : told === 1
                ? "The guest"
                : `The ${told} guests`
          } ${told === 1 ? "gets" : "get"} one message with the new ${
            newStart ? "time" : "length"
          }${told < guests.length ? "; those not going aren't told" : ""}.`,
    saveLabel: tells ? `Save and tell ${told}` : "Save",
    /** Guests go by the time they were told. */
    stillSee:
      newStart && guests.length > 0
        ? `${guests.length === 1 ? "Your guest still sees" : "Guests still see"} ${shortWhen(initial.startsAt)}`
        : null,
    save: (onSaved: () => void) => {
      setError(null);
      const payload: UpdateMeetingRequest = {};
      const back: UpdateMeetingRequest = {};
      if (!values.title.trim()) return setError("Give the meeting a name.");
      if (newTitle) {
        payload.title = values.title.trim();
        back.title = initial.title;
      }
      if (newStart) {
        const instant = wallValueToInstant(values.startsAt, zone);
        if (!instant) return setError("Pick a day and a time.");
        payload.startsAt = instant.toISOString();
        back.startsAt = session!.startsAt;
      }
      if (newLength) {
        payload.durationMinutes = Number(values.duration);
        back.durationMinutes = Number(initial.duration);
      }
      const meetingId = meeting.workshop.id;
      update.mutate(
        { meetingId, payload },
        {
          onSuccess: () => {
            setTyped({});
            onSaved();
            // A message that went out cannot be taken back.
            if (tells)
              say(`Saved. ${told} ${told === 1 ? "person" : "people"} told`);
            else
              say("Saved.", () =>
                update.mutateAsync({ meetingId, payload: back }),
              );
          },
          onError: (failure) => {
            setError(getApiError(failure).message || "Couldn't save it.");
            // It may have been refused because the meeting has just started.
            refetch();
          },
        },
      );
    },
  };
}

export type MeetingChange = ReturnType<typeof useMeetingChange>;

/** What the "Change meeting" window holds. */
export function MeetingChangeForm({
  change,
  onClose,
}: {
  change: MeetingChange;
  onClose: () => void;
}) {
  const [askingToLeave, setAskingToLeave] = useState(false);
  const { initial, values, pending } = change;
  const lengths = DURATION_OPTIONS.some(([value]) => value === initial.duration)
    ? DURATION_OPTIONS
    : [
        ...DURATION_OPTIONS,
        [initial.duration, `${initial.duration} minutes`] as const,
      ];
  const length =
    lengths.find(([value]) => value === values.duration)?.[1] ?? "";
  const leave = () => {
    change.drop();
    onClose();
  };
  return (
    <form
      noValidate
      autoComplete="off"
      className="grid gap-3.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (change.changed && !pending) change.save(onClose);
      }}
    >
      <ConfirmActionModal
        id="meeting-change-unsaved"
        isOpen={askingToLeave}
        onClose={() => setAskingToLeave(false)}
        onConfirm={leave}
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
      <label className="grid gap-1.5">
        <span className={fieldLabelClasses}>Name</span>
        <input
          className={taskFieldClasses}
          value={values.title}
          onChange={(event) => change.type("title", event.target.value)}
          // A space at its end is no change to keep.
          onBlur={() => change.type("title", values.title.trim())}
          disabled={pending}
          maxLength={160}
          autoFocus
        />
      </label>
      {change.started ? null : (
        <>
          <div className="grid gap-1.5">
            <label
              htmlFor="meeting-change-starts"
              className={fieldLabelClasses}
            >
              Starts
            </label>
            <ThemedDateTimePicker
              id="meeting-change-starts"
              value={values.startsAt}
              onChange={(value) => change.type("startsAt", value)}
              disabled={pending}
              ariaLabel="Starts"
              placeholder="Day and time"
              className="w-full"
              triggerClassName={`${dateFieldColours} h-11 rounded-xl! text-sm!`}
            />
            {change.stillSee ? (
              <p className="m-0 text-[0.8125rem] text-(--muted)">
                {change.stillSee}
              </p>
            ) : null}
          </div>
          <div className="grid gap-1.5">
            <span className={fieldLabelClasses}>Length</span>
            <TaskMenu
              heading="How long is it?"
              value={values.duration}
              options={lengths.map(([value, label]) => ({ value, label }))}
              onPick={(value) => change.type("duration", value)}
              trigger={
                <PickButton
                  label={`Length: ${length}`}
                  disabled={pending}
                  icon={
                    <Clock
                      size={18}
                      aria-hidden="true"
                      className="shrink-0 text-(--muted)"
                    />
                  }
                >
                  {length}
                </PickButton>
              }
            />
          </div>
        </>
      )}
      {change.error ? (
        <p className="m-0 text-[0.8125rem] text-rose-500" role="alert">
          {change.error}
        </p>
      ) : null}
      <p className="m-0 text-[0.8125rem] text-(--muted)" role="status">
        {change.message}
      </p>
      <WindowButtons
        no="Cancel"
        onNo={() => (change.changed ? setAskingToLeave(true) : leave())}
        yes={pending ? "Saving…" : change.saveLabel}
        disabled={!change.changed || pending}
      />
    </form>
  );
}
