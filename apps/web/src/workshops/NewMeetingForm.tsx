import { BroadcastIcon as Broadcast } from "@phosphor-icons/react/Broadcast";
import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { GlobeIcon as Globe } from "@phosphor-icons/react/Globe";
import { LockSimpleIcon as LockSimple } from "@phosphor-icons/react/LockSimple";
import { UserPlusIcon as UserPlus } from "@phosphor-icons/react/UserPlus";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import {
  MEETING_DEFAULT_SEATS,
  MEETING_MAX_INVITEES,
  MEETING_MAX_SEATS,
  type Meeting,
  type MeetingLinkAccess,
  type MeetingNotify,
} from "@veolms/contracts";
import { useEffect, useRef, useState } from "react";

import { UnsavedPanelGuard, useSidePanel } from "../components/SidePanel";
import { getApiError } from "../lib/api-error";
import { holdPageReload } from "../lib/chunk-reload";
import { useCreateMeeting } from "../services/workshops";
import { askFirst } from "../shell/askFirst";
import { useAuthStore } from "../store/auth.store";
import { StudentAvatar } from "../students/StudentAvatar";
import { SmallWindow } from "../tasks/SmallWindow";
import { TaskMenu } from "../tasks/TaskMenu";
import { taskFieldClasses } from "../tasks/taskStyles";
import { ThemedDateTimePicker } from "../ThemedDateTimePicker";
import type { CoverValue } from "./coverUpload";
import { useKeptForm } from "./keptForm";
import {
  fieldLabelClasses,
  panelLineClasses,
  PickButton,
  PictureField,
  stopPicture,
  WindowButtons,
} from "./LivePanelParts";
import { PeoplePicker, type Person } from "./PeoplePicker";
import {
  browserTimeZone,
  dateFieldColours,
  DURATION_OPTIONS,
  instantToWallValue,
  wallValueToInstant,
} from "./workshopHelpers";

interface NewMeeting extends CoverValue {
  title: string;
  when: "now" | "later";
  startsAt: string;
  duration: string;
  access: MeetingLinkAccess;
  seats: string;
  customSeats: string;
  people: Person[];
  notify: MeetingNotify;
}

const SEATS = ["10", "25", "50", "100"];
const grey = "shrink-0 text-(--muted)";

/** Tomorrow evening, for a meeting that is planned. */
function emptyMeeting(): NewMeeting {
  const evening = new Date();
  evening.setDate(evening.getDate() + 1);
  evening.setHours(19, 0, 0, 0);
  return {
    title: "",
    when: "now",
    startsAt: instantToWallValue(evening.toISOString(), browserTimeZone()),
    duration: "60",
    access: "anyone",
    seats: String(MEETING_DEFAULT_SEATS),
    customSeats: "",
    people: [],
    notify: "calendar",
    coverMediaId: null,
    coverUrl: null,
  };
}

export const accessMenu = {
  heading: "Who can join?",
  options: [
    {
      value: "anyone" as const,
      label: "Anyone with the link",
      icon: <Globe size={17} aria-hidden="true" className={grey} />,
    },
    {
      value: "invited" as const,
      label: "Only people I add",
      icon: <LockSimple size={17} aria-hidden="true" className={grey} />,
    },
  ],
};

/** A new meeting, in the side panel. Closing it keeps what is filled in. */
export function NewMeetingForm({
  onCreated,
  onFailed,
}: {
  onCreated: (meeting: Meeting) => void;
  onFailed: (message: string) => void;
}) {
  const { close } = useSidePanel();
  const user = useAuthStore((state) => state.user);
  const zone = browserTimeZone();
  const { values, set, drop, send } = useKeptForm("meeting", emptyMeeting);
  const [error, setError] = useState<string | null>(null);
  const [addsPeople, setAddsPeople] = useState(false);
  const [picking, setPicking] = useState(false);
  const [creating, setCreating] = useState(false);
  const create = useCreateMeeting();
  // It can be made after the panel has closed: that must not open it again.
  const openRef = useRef(true);
  useEffect(() => {
    openRef.current = true;
    return () => {
      openRef.current = false;
    };
  }, []);
  /** Chosen, or answered already: no question. */
  const leavesRef = useRef(false);
  const peopleRef = useRef<HTMLDivElement>(null);
  const hostName = user?.displayName || user?.username || "you";
  const change = (next: Partial<NewMeeting>) => {
    setError(null);
    set(next);
  };

  const submit = async () => {
    let start: Date | null = null;
    if (values.when === "later") {
      start = wallValueToInstant(values.startsAt, zone);
      if (!start) return setError("Pick a day and a time.");
      if (start.getTime() < Date.now())
        return setError("That time is over. Pick a later one.");
    }
    const seatCap = Number(
      values.seats === "custom" ? values.customSeats : values.seats,
    );
    if (
      !Number.isInteger(seatCap) ||
      seatCap < 2 ||
      seatCap > MEETING_MAX_SEATS
    )
      return setError(`Pick between 2 and ${MEETING_MAX_SEATS} people.`);
    if (values.people.length > MEETING_MAX_INVITEES)
      return setError(`Add up to ${MEETING_MAX_INVITEES} people.`);
    setCreating(true);
    // The panel can be left while this goes on: a reload would cut it off.
    const letGo = holdPageReload();
    const sendFailed = send();
    try {
      const meeting = await create.mutateAsync({
        ...(values.title.trim() ? { title: values.title.trim() } : {}),
        ...(start
          ? {
              startsAt: start.toISOString(),
              durationMinutes: Number(values.duration),
            }
          : {}),
        timeZone: zone,
        linkAccess: values.access,
        inviteeUserIds: values.people.map((person) => person.userId),
        seatCap,
        notify: values.notify,
        coverMediaId: values.coverMediaId,
        coverUrl: values.coverUrl,
      });
      if (openRef.current) {
        drop();
        leavesRef.current = true;
        onCreated(meeting);
      }
    } catch (failure) {
      sendFailed();
      const message = getApiError(failure).message || "Couldn't create it.";
      if (openRef.current) setError(message);
      else onFailed(`The meeting was not made. ${message}`);
    } finally {
      letGo();
      setCreating(false);
    }
  };

  const cancel = () => {
    const leave = () => {
      leavesRef.current = true;
      drop();
      close();
    };
    if (picking) askFirst(stopPicture, leave);
    else leave();
  };

  const length =
    DURATION_OPTIONS.find(([value]) => value === values.duration)?.[1] ?? "";
  const access = accessMenu.options.find(
    ({ value }) => value === values.access,
  )!;
  const seats =
    values.seats === "custom" ? "Another number" : `${values.seats} people`;
  const added =
    values.people.length === 1
      ? values.people[0]!.name
      : `${values.people.length} people`;

  return (
    <form
      noValidate
      autoComplete="off"
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (!creating && !picking) void submit();
      }}
    >
      <UnsavedPanelGuard
        unsaved={creating || picking}
        allows={() => leavesRef.current}
        {...(creating
          ? {
              title: "Still saving",
              description:
                "Leaving does not stop it: the meeting may still be made and the people told.",
            }
          : stopPicture)}
      />
      <div
        // What is typed while it is sent would be lost.
        inert={creating}
        className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-4.5 overflow-x-hidden overflow-y-auto overscroll-contain p-5 max-sm:px-4"
      >
        <label className="grid gap-1.5">
          <span className={fieldLabelClasses}>Name (optional)</span>
          <input
            className={taskFieldClasses}
            value={values.title}
            onChange={(event) => change({ title: event.target.value })}
            placeholder={`Meeting with ${hostName}`}
            maxLength={160}
            autoFocus
          />
        </label>
        <PictureField
          picture={{
            kind: "meeting",
            coverUrl: values.coverUrl,
          }}
          onChange={change}
          onFailed={onFailed}
          onBusy={setPicking}
        />
        <div className="grid gap-1.5">
          <span className={fieldLabelClasses}>When</span>
          <TaskMenu
            heading="When does it start?"
            value={values.when}
            options={[
              {
                value: "now",
                label: "Start now",
                icon: (
                  <Broadcast
                    size={17}
                    aria-hidden="true"
                    className="shrink-0 text-emerald-500"
                  />
                ),
              },
              {
                value: "later",
                label: "On a day you pick",
                icon: (
                  <CalendarBlank
                    size={17}
                    aria-hidden="true"
                    className={grey}
                  />
                ),
              },
            ]}
            onPick={(when) => change({ when })}
            trigger={
              <PickButton
                label={`When: ${values.when === "now" ? "Start now" : "On a day you pick"}`}
                icon={
                  values.when === "now" ? (
                    <Broadcast
                      size={18}
                      aria-hidden="true"
                      className="shrink-0 text-emerald-500"
                    />
                  ) : (
                    <CalendarBlank
                      size={18}
                      aria-hidden="true"
                      className={grey}
                    />
                  )
                }
              >
                {values.when === "now" ? "Start now" : "On a day you pick"}
              </PickButton>
            }
          />
        </div>
        {values.when === "later" ? (
          <>
            <div className="grid gap-1.5">
              <label htmlFor="meeting-starts-at" className={fieldLabelClasses}>
                Starts
              </label>
              <ThemedDateTimePicker
                id="meeting-starts-at"
                value={values.startsAt}
                onChange={(startsAt) => change({ startsAt })}
                ariaLabel="Starts"
                placeholder="Day and time"
                className="w-full"
                triggerClassName={`${dateFieldColours} h-11 rounded-xl! text-sm!`}
              />
            </div>
            <div className="grid gap-1.5">
              <span className={fieldLabelClasses}>Length</span>
              <TaskMenu
                heading="How long is it?"
                value={values.duration}
                options={DURATION_OPTIONS.map(([value, label]) => ({
                  value,
                  label,
                }))}
                onPick={(duration) => change({ duration })}
                trigger={
                  <PickButton
                    label={`Length: ${length}`}
                    icon={
                      <Clock size={18} aria-hidden="true" className={grey} />
                    }
                  >
                    {length}
                  </PickButton>
                }
              />
            </div>
          </>
        ) : null}
        <div className="grid gap-1.5">
          <span className={fieldLabelClasses}>Who can join</span>
          <TaskMenu
            {...accessMenu}
            value={values.access}
            onPick={(next) => change({ access: next })}
            trigger={
              <PickButton
                label={`Who can join: ${access.label}`}
                icon={access.icon}
              >
                {access.label}
              </PickButton>
            }
          />
        </div>
        <div ref={peopleRef} className="grid gap-1.5">
          <span className={fieldLabelClasses}>People (optional)</span>
          <SmallWindow
            anchor={peopleRef}
            open={addsPeople}
            onOpenChange={setAddsPeople}
            icon={UserPlus}
            title="Add people"
            line="Everybody added gets a notice in the app."
            trigger={
              <PickButton
                label={values.people.length ? `People: ${added}` : "Add people"}
                icon={
                  values.people.length ? (
                    <span className="flex shrink-0 -space-x-1.5">
                      {values.people.slice(0, 4).map((person) => (
                        <StudentAvatar
                          key={person.userId}
                          name={person.name}
                          src={person.avatarUrl}
                          size={24}
                        />
                      ))}
                    </span>
                  ) : (
                    <UserPlus size={18} aria-hidden="true" className={grey} />
                  )
                }
              >
                {values.people.length ? (
                  added
                ) : (
                  <span className="text-(--muted)">Add people</span>
                )}
              </PickButton>
            }
          >
            {(shut) => (
              <PeoplePicker
                initial={values.people}
                notify={values.notify}
                noneLabel="Nobody"
                onCancel={shut}
                onDone={(people, notify) => {
                  change({ people, notify });
                  shut();
                }}
              />
            )}
          </SmallWindow>
        </div>
        <div className="grid gap-1.5">
          <span className={fieldLabelClasses}>Up to how many on the call</span>
          <TaskMenu
            heading="Up to how many?"
            value={values.seats}
            options={[
              ...SEATS.map((value) => ({ value, label: `${value} people` })),
              { value: "custom", label: "Another number" },
            ]}
            onPick={(next) => change({ seats: next })}
            trigger={
              <PickButton
                label={`Up to how many on the call: ${seats}`}
                icon={<Users size={18} aria-hidden="true" className={grey} />}
              >
                {seats}
              </PickButton>
            }
          />
        </div>
        {values.seats === "custom" ? (
          <label className="grid gap-1.5">
            <span className={fieldLabelClasses}>
              How many people, up to {MEETING_MAX_SEATS}
            </span>
            <input
              className={taskFieldClasses}
              type="number"
              inputMode="numeric"
              min={2}
              max={MEETING_MAX_SEATS}
              value={values.customSeats}
              onChange={(event) => change({ customSeats: event.target.value })}
            />
          </label>
        ) : null}
      </div>
      <div
        className={`grid shrink-0 gap-2.5 border-0 border-t px-5 py-4 max-sm:px-4 ${panelLineClasses}`}
      >
        {error ? (
          <p className="m-0 text-sm text-rose-500" role="alert">
            {error}
          </p>
        ) : null}
        <WindowButtons
          no="Cancel"
          onNo={cancel}
          yes={
            creating
              ? "Creating…"
              : values.when === "now"
                ? "Create and get link"
                : "Schedule"
          }
          disabled={picking}
          busy={creating}
        />
      </div>
    </form>
  );
}
