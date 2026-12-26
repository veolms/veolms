import { CalendarPlusIcon as CalendarPlus } from "@phosphor-icons/react/CalendarPlus";
import { CalendarXIcon as CalendarX } from "@phosphor-icons/react/CalendarX";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { EnvelopeSimpleIcon as EnvelopeSimple } from "@phosphor-icons/react/EnvelopeSimple";
import { GlobeHemisphereEastIcon as Globe } from "@phosphor-icons/react/GlobeHemisphereEast";
import { LockSimpleIcon as Lock } from "@phosphor-icons/react/LockSimple";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import {
  MEETING_DEFAULT_SEATS,
  calendarEndsAt,
  MEETING_MAX_SEATS,
  type Meeting,
  type MeetingLinkAccess,
  type MeetingNotify,
} from "@veolms/contracts";
import { useEffect, useRef, useState } from "react";

import { Button } from "../components/Button";
import { SidePanelHeader, UnsavedPanelGuard } from "../components/SidePanel";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { ThemedDateTimePicker } from "../ThemedDateTimePicker";
import { ThemedSelect } from "../ThemedSelect";
import { copyTextToClipboard } from "../lib/clipboard";
import { ConfirmActionModal } from "../shell/ConfirmActionModal";
import { getApiError } from "../lib/api-error";
import {
  useCancelMeeting,
  useCreateMeeting,
  useInviteToMeeting,
  useMeeting,
  useMeetingPeople,
  useUpdateMeeting,
} from "../services/workshops";
import { AddToCalendarButton } from "./AddToCalendarButton";
import { absoluteClassUrl } from "./calendarLinks";
import { MeetingChangeForm } from "./MeetingChangeForm";
import { Avatar, PeopleChips, type Person } from "./MeetingPeopleChips";
import {
  dateFieldColours,
  DURATION_OPTIONS,
  browserTimeZone,
  fieldClass,
  formatSessionWhen,
  inputClass,
  selectTriggerClass,
  wallValueToInstant,
} from "./workshopHelpers";

/**
 * A meeting in the Live page's side panel, in two steps at most: who and
 * when (both optional), then the link to copy, Join, and Add to calendar.
 * Opening an existing meeting shows the second step, where more people can
 * be added, and where whoever made it changes or cancels it.
 */
export function MeetingPanel({
  meetingId,
  onCreated,
  onCancelled,
}: {
  /** The meeting to show; "new" starts one. */
  meetingId: string;
  onCreated: (meetingId: string) => void;
  /** The meeting was cancelled: close the panel. */
  onCancelled: () => void;
}) {
  const isNew = meetingId === "new";
  const existing = useMeeting(isNew ? null : meetingId);

  if (isNew) {
    return (
      <>
        <SidePanelHeader title="New meeting" />
        <MeetingForm onCreated={(meeting) => onCreated(meeting.workshop.id)} />
      </>
    );
  }
  return (
    <>
      <SidePanelHeader title="Meeting" />
      {existing.data ? (
        <MeetingReady meeting={existing.data} onCancelled={onCancelled} />
      ) : existing.isError ? (
        <div className="p-5 text-sm">
          <p role="alert" className="m-0 mb-4 text-(--text)">
            This meeting could not be opened.
          </p>
          <Button onClick={() => void existing.refetch()}>Try again</Button>
        </div>
      ) : (
        <div className="grid gap-2 p-5">
          <span className="h-11 animate-pulse rounded-xl bg-(--surface-strong)" />
          <span className="h-24 animate-pulse rounded-xl bg-(--surface-strong)" />
        </div>
      )}
    </>
  );
}

function MeetingForm({ onCreated }: { onCreated: (meeting: Meeting) => void }) {
  const zone = browserTimeZone();
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState<"now" | "later">("now");
  const [startsAt, setStartsAt] = useState("");
  const [duration, setDuration] = useState("60");
  const [access, setAccess] = useState<MeetingLinkAccess>("anyone");
  const [people, setPeople] = useState<Person[]>([]);
  const [seats, setSeats] = useState<SeatChoice>(
    String(MEETING_DEFAULT_SEATS) as SeatChoice,
  );
  const [customSeats, setCustomSeats] = useState("");
  const [notify, setNotify] = useState<MeetingNotify>("calendar");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const create = useCreateMeeting();
  // What was chosen, to tell a form that was used from one just opened.
  const values = JSON.stringify([
    title,
    when,
    startsAt,
    duration,
    access,
    people,
    seats,
    customSeats,
    notify,
    typed,
  ]);
  const [initialValues] = useState(values);
  const createdRef = useRef(false);

  const submit = () => {
    setError(null);
    if (typed.trim()) {
      setError(
        "Tap the person's name in the list to add them, or clear the search.",
      );
      return;
    }
    let start: string | undefined;
    if (when === "later") {
      const instant = wallValueToInstant(startsAt, zone);
      if (!instant) {
        setError("Pick a date and time.");
        return;
      }
      start = instant.toISOString();
    }
    const seatCap = seats === "custom" ? Number(customSeats) : Number(seats);
    if (
      !Number.isInteger(seatCap) ||
      seatCap < 2 ||
      seatCap > MEETING_MAX_SEATS
    ) {
      setError(`Pick between 2 and ${MEETING_MAX_SEATS} people.`);
      return;
    }
    create.mutate(
      {
        ...(title.trim() ? { title: title.trim() } : {}),
        ...(start ? { startsAt: start } : {}),
        ...(start ? { durationMinutes: Number(duration) } : {}),
        timeZone: zone,
        linkAccess: access,
        inviteeUserIds: people.map((person) => person.userId),
        seatCap,
        notify,
      },
      {
        onSuccess: (meeting) => {
          createdRef.current = true;
          onCreated(meeting);
        },
        onError: (failure) =>
          setError(getApiError(failure).message || "Couldn't create it."),
      },
    );
  };

  return (
    <>
      <UnsavedPanelGuard
        unsaved={values !== initialValues}
        allows={() => createdRef.current}
        description="The meeting is not created yet. If you leave, what you filled in is lost."
      />
      <div className="@container grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-4 overflow-x-hidden overflow-y-auto p-5">
        <input
          className={fieldClass}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Meeting name (optional)"
          aria-label="Meeting name"
          maxLength={160}
          autoFocus
        />

        <Segmented
          label="When"
          value={when}
          onChange={setWhen}
          options={[
            ["now", "Start now"],
            ["later", "Schedule"],
          ]}
        />
        {when === "later" ? (
          <div className="grid gap-3 @md:grid-cols-[minmax(0,1fr)_10rem]">
            <ThemedDateTimePicker
              id="meeting-starts-at"
              value={startsAt}
              onChange={setStartsAt}
              ariaLabel="Starts at"
              placeholder="Date and time"
              className="w-full"
              triggerClassName={dateFieldColours}
            />
            <div className={`${fieldClass} flex w-full items-center`}>
              <ThemedSelect
                id="meeting-duration"
                value={duration}
                onValueChange={setDuration}
                options={DURATION_OPTIONS}
                ariaLabel="Duration"
                triggerClassName={selectTriggerClass}
              />
            </div>
          </div>
        ) : null}

        <AccessChoice value={access} onChange={setAccess} />

        <SeatsChoice
          value={seats}
          onChange={setSeats}
          custom={customSeats}
          onCustomChange={setCustomSeats}
        />

        <PeoplePicker
          selected={people}
          onTypedChange={setTyped}
          onAdd={(person) =>
            setPeople((current) =>
              current.some((item) => item.userId === person.userId)
                ? current
                : [...current, person],
            )
          }
          onRemove={(userId) =>
            setPeople((current) =>
              current.filter((item) => item.userId !== userId),
            )
          }
        />
        {people.length > 0 ? (
          <NotifyChoice value={notify} onChange={setNotify} />
        ) : null}

        {error ? (
          <p className="m-0 text-[0.82rem] text-rose-500" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-(--border) p-4">
        <Button onClick={submit} disabled={create.isPending}>
          <VideoCamera size={17} weight="bold" />
          {create.isPending
            ? "Creating…"
            : when === "now"
              ? "Create and get link"
              : "Schedule"}
        </Button>
      </div>
    </>
  );
}

const textActionClass =
  "-mx-1 inline-flex min-h-8 cursor-pointer items-center rounded-md border-0 bg-transparent px-1 text-[0.875rem]! font-semibold! hover:underline focus-visible:outline-2 focus-visible:outline-(--accent) pointer-coarse:min-h-11";

/** The meeting's link, Join, Add to calendar, and more people. */
function MeetingReady({
  meeting,
  onCancelled,
}: {
  meeting: Meeting;
  onCancelled: () => void;
}) {
  const zone = browserTimeZone();
  const session = meeting.workshop.sessions.find(
    (item) => item.id === meeting.sessionId,
  );
  const link = absoluteClassUrl(meeting.joinPath);
  const [copied, setCopied] = useState(false);
  const update = useUpdateMeeting();
  const invite = useInviteToMeeting();
  const [notify, setNotify] = useState<MeetingNotify>("calendar");
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const cancel = useCancelMeeting();
  const { refetch } = useMeeting(meeting.workshop.id);
  // Back from the form, the keyboard is where it left off.
  const returnFocus = useRef(false);
  // Over once its time has passed or the room was closed; a room still
  // running past its end can be joined.
  const over =
    session &&
    (session.liveState === "ended" ||
      (session.liveState !== "live" &&
        Date.parse(session.endsAt) <= Date.now()));
  const startsSoon =
    session && !over
      ? Date.parse(session.startsAt) - Date.now() < 15 * 60_000
      : false;
  const told = meeting.invitees.filter((person) => !person.declined).length;
  const running = session?.liveState === "live";

  if (meeting.workshop.status === "cancelled") {
    return (
      <div className="p-5">
        <h2 className="m-0 text-lg font-bold tracking-tight break-words text-(--text)">
          {meeting.workshop.title}
        </h2>
        <p className="m-0 mt-1 text-[0.84rem] text-(--muted)">
          This meeting was cancelled.
        </p>
      </div>
    );
  }
  if (editing && session) {
    return (
      <MeetingChangeForm
        meeting={meeting}
        onDone={() => {
          returnFocus.current = true;
          setEditing(false);
        }}
      />
    );
  }

  return (
    <div className="@container grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-4 overflow-x-hidden overflow-y-auto p-5">
      <div>
        <h2 className="m-0 text-lg font-bold tracking-tight break-words text-(--text)">
          {meeting.workshop.title}
        </h2>
        {session ? (
          <p className="m-0 mt-1 text-[0.84rem] text-(--muted)">
            {startsSoon
              ? "Ready now"
              : formatSessionWhen(session.startsAt, session.endsAt, zone)}
          </p>
        ) : null}
      </div>

      <div className="flex items-center gap-2 rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_40%,var(--surface))] py-1.5 pr-1.5 pl-3">
        <span className="min-w-0 flex-1 truncate text-[0.84rem] text-(--text-secondary,var(--muted))">
          {link}
        </span>
        <Button
          variant="quiet"
          className="h-9! px-3!"
          onClick={() =>
            void copyTextToClipboard(link).then((ok) => {
              if (!ok) return;
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1800);
            })
          }
        >
          {copied ? <Check size={16} weight="bold" /> : <Copy size={16} />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          className="flex-1"
          onClick={() => window.open(meeting.joinPath, "_blank", "noopener")}
        >
          <VideoCamera size={17} weight="bold" />
          {startsSoon ? "Join now" : "Open room"}
        </Button>
        {session ? (
          <AddToCalendarButton
            uid={`${meeting.sessionId}@veolms`}
            event={{
              title: meeting.workshop.title,
              startsAt: session.startsAt,
              endsAt: calendarEndsAt(session.startsAt, session.endsAt),
              url: link,
            }}
          />
        ) : null}
      </div>

      {meeting.canChange && session && !over ? (
        <div className="flex flex-wrap gap-x-6">
          <button
            type="button"
            ref={(button) => {
              if (!button || !returnFocus.current) return;
              returnFocus.current = false;
              button.focus();
            }}
            className={`${textActionClass} text-(--text)`}
            onClick={() => {
              setError(null);
              setEditing(true);
            }}
          >
            Change meeting
          </button>
          <button
            type="button"
            className={`${textActionClass} text-(--danger)`}
            disabled={cancel.isPending}
            onClick={() => {
              setError(null);
              // The question says how many are told: ask again.
              void refetch();
              setConfirming(true);
            }}
          >
            Cancel meeting
          </button>
        </div>
      ) : null}
      <ConfirmActionModal
        id="cancel-meeting"
        isOpen={confirming}
        onClose={() => setConfirming(false)}
        // Out of the way first: closing it and the panel at once would
        // leave the panel open.
        closeOnConfirm
        onConfirm={() =>
          cancel.mutate(meeting.workshop.id, {
            onSuccess: onCancelled,
            onError: (failure) =>
              setError(getApiError(failure).message || "Couldn't cancel it."),
          })
        }
        icon={CalendarX}
        title={`Cancel ${meeting.workshop.title}?`}
        description={[
          told === 0
            ? null
            : `${
                told < meeting.invitees.length
                  ? `${told} ${told === 1 ? "guest is" : "guests are"}`
                  : told === 1
                    ? "The guest is"
                    : `The ${told} guests are`
              } told once, and it leaves their calendar.`,
          running ? "The call ends for everyone on it." : null,
          "The link stops working. This can't be undone.",
        ]
          .filter(Boolean)
          .join(" ")}
        cancelLabel="Keep meeting"
        confirmLabel="Cancel meeting"
        pendingLabel="Cancelling…"
        tone="danger"
        alert
        emphasizedActions
        overlayClassName="z-250"
      />

      <AccessChoice
        value={meeting.workshop.linkAccess}
        disabled={update.isPending}
        onChange={(linkAccess) =>
          update.mutate(
            { meetingId: meeting.workshop.id, payload: { linkAccess } },
            { onError: (failure) => setError(getApiError(failure).message) },
          )
        }
      />

      <PeoplePicker
        selected={meeting.invitees}
        busy={invite.isPending}
        onAdd={(person) =>
          invite.mutate(
            {
              meetingId: meeting.workshop.id,
              userIds: [person.userId],
              notify,
            },
            { onError: (failure) => setError(getApiError(failure).message) },
          )
        }
      />
      <NotifyChoice value={notify} onChange={setNotify} />

      {error ? (
        <p className="m-0 text-[0.82rem] text-rose-500" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Segmented<Value extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  options: readonly [Value, string][];
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="grid grid-flow-col auto-cols-fr gap-1 rounded-xl border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_80%,var(--surface))] p-1"
    >
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          onClick={() => onChange(id)}
          className={`h-9 cursor-pointer rounded-lg text-[0.84rem] font-semibold transition-colors ${
            value === id
              ? "bg-(--card-surface,var(--surface)) text-(--text) shadow-(--card-compact-shadow)"
              : "text-(--muted) hover:text-(--text)"
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

type SeatChoice = "10" | "25" | "50" | "100" | "custom";

/** How many can be on the call: books only the seats the meeting needs. */
function SeatsChoice({
  value,
  onChange,
  custom,
  onCustomChange,
}: {
  value: SeatChoice;
  onChange: (value: SeatChoice) => void;
  custom: string;
  onCustomChange: (value: string) => void;
}) {
  return (
    <div className="grid gap-2">
      <p className="m-0 text-[0.8rem] font-semibold text-(--muted)">
        Up to how many on the call
      </p>
      <Segmented
        label="Up to how many on the call"
        value={value}
        onChange={onChange}
        options={[
          ["10", "10"],
          ["25", "25"],
          ["50", "50"],
          ["100", "100"],
          ["custom", "Custom"],
        ]}
      />
      {value === "custom" ? (
        <input
          className={fieldClass}
          type="number"
          inputMode="numeric"
          min={2}
          max={MEETING_MAX_SEATS}
          value={custom}
          onChange={(event) => onCustomChange(event.target.value)}
          placeholder={`How many people (up to ${MEETING_MAX_SEATS})`}
          aria-label="How many people"
          autoFocus
        />
      ) : null}
    </div>
  );
}

/**
 * How the people added hear of it. They always get a notice in the app;
 * the two switches add an email, and a calendar invite (which comes by
 * email, so it turns the email on too).
 */
function NotifyChoice({
  value,
  onChange,
}: {
  value: MeetingNotify;
  onChange: (value: MeetingNotify) => void;
}) {
  const calendar = value === "calendar";
  const email = value !== "app";
  const row = (
    icon: React.ReactNode,
    title: string,
    hint: string,
    checked: boolean,
    set: (checked: boolean) => void,
    disabled = false,
  ) => (
    <div className="flex items-center gap-3 px-3.5 py-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-(--accent)/12 text-(--accent-ink,var(--accent))">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[0.86rem] font-semibold text-(--text)">
          {title}
        </span>
        <span className="block text-[0.76rem] leading-5 text-(--muted)">
          {hint}
        </span>
      </span>
      <ToggleSwitch
        checked={checked}
        onChange={set}
        label={title}
        disabled={disabled}
      />
    </div>
  );
  return (
    <div className="grid gap-2">
      <div className="grid divide-y divide-[color-mix(in_srgb,var(--text)_8%,transparent)] rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_40%,var(--surface))]">
        {row(
          <CalendarPlus size={17} weight="bold" />,
          "Add to their calendar",
          "A calendar invite by email, so it shows in their calendar.",
          calendar,
          (on) => onChange(on ? "calendar" : "email"),
        )}
        {row(
          <EnvelopeSimple size={17} weight="bold" />,
          "Send email",
          calendar
            ? "On with the calendar invite."
            : "An email with the meeting link.",
          email,
          (on) => onChange(on ? "email" : "app"),
          calendar,
        )}
      </div>
      <p className="m-0 text-[0.76rem] text-(--muted)">
        Everyone added also gets a notice in the app.
      </p>
    </div>
  );
}

function AccessChoice({
  value,
  onChange,
  disabled = false,
}: {
  value: MeetingLinkAccess;
  onChange: (value: MeetingLinkAccess) => void;
  disabled?: boolean;
}) {
  const choices: [MeetingLinkAccess, string, typeof Globe][] = [
    ["anyone", "Anyone with the link", Globe],
    ["invited", "Only people I add", Lock],
  ];
  return (
    <div
      role="radiogroup"
      aria-label="Who can join"
      className="grid gap-2 @md:grid-cols-2"
    >
      {choices.map(([id, text, Icon]) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          disabled={disabled}
          onClick={() => onChange(id)}
          className={`flex h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 text-left text-[0.84rem] font-semibold transition-colors disabled:opacity-60 ${
            value === id
              ? "border-(--accent) bg-(--accent)/8 text-(--text)"
              : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-(--muted) hover:text-(--text)"
          }`}
        >
          <Icon size={17} weight={value === id ? "fill" : "regular"} />
          {text}
        </button>
      ))}
    </div>
  );
}

/** Search people by name or email; the chosen ones show as chips. */
function PeoplePicker({
  selected,
  onAdd,
  onRemove,
  onTypedChange,
  busy = false,
}: {
  selected: Person[];
  onAdd: (person: Person) => void;
  onRemove?: (userId: string) => void;
  /** What is typed in the search and not yet picked. */
  onTypedChange?: (typed: string) => void;
  busy?: boolean;
}) {
  const [query, setQueryState] = useState("");
  const setQuery = (value: string) => {
    setQueryState(value);
    onTypedChange?.(value);
  };
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const results = useMeetingPeople(search);
  const chosen = new Set(selected.map((person) => person.userId));
  const matches = (results.data?.items ?? []).filter(
    (person) => !chosen.has(person.userId),
  );

  return (
    <div className="grid gap-2">
      <label className="relative block">
        <span className="sr-only">Add people</span>
        <MagnifyingGlass
          size={16}
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-(--muted)"
          aria-hidden="true"
        />
        <input
          className={`${inputClass} h-11 w-full rounded-xl pl-9!`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Add people by name or email"
          type="search"
          disabled={busy}
          onKeyDown={(event) => {
            // Enter adds the first match.
            if (event.key !== "Enter") return;
            event.preventDefault();
            const first = matches[0];
            if (first) {
              onAdd(first);
              setQuery("");
            }
          }}
        />
      </label>

      {search.length >= 2 ? (
        <div className="max-h-48 overflow-y-auto rounded-xl border border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
          {results.isPending ? (
            <p className="m-0 px-3 py-3 text-[0.82rem] text-(--muted)">
              Searching…
            </p>
          ) : matches.length === 0 ? (
            <p className="m-0 px-3 py-3 text-[0.82rem] text-(--muted)">
              No one found.
            </p>
          ) : (
            matches.map((person) => (
              <button
                key={person.userId}
                type="button"
                onClick={() => {
                  onAdd(person);
                  setQuery("");
                }}
                className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left hover:bg-(--hover)"
              >
                <Avatar person={person} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[0.86rem] font-semibold text-(--text)">
                    {person.name}
                  </span>
                  {person.email ? (
                    <span className="block truncate text-xs text-(--muted)">
                      {person.email}
                    </span>
                  ) : null}
                </span>
              </button>
            ))
          )}
        </div>
      ) : null}

      <PeopleChips people={selected} onRemove={onRemove} />
    </div>
  );
}
