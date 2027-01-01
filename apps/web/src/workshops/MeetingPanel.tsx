import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { CalendarPlusIcon as CalendarPlus } from "@phosphor-icons/react/CalendarPlus";
import { CalendarXIcon as CalendarX } from "@phosphor-icons/react/CalendarX";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { DotsThreeIcon as DotsThree } from "@phosphor-icons/react/DotsThree";
import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { UserPlusIcon as UserPlus } from "@phosphor-icons/react/UserPlus";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import {
  calendarEndsAt,
  MEETING_DEFAULT_SEATS,
  workshopSessionState,
  type Meeting,
} from "@veolms/contracts";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";

import { Button } from "../components/Button";
import { LoadError } from "../components/LoadError";
import {
  ADDRESS_KEYS,
  useAddressFilters,
  useSearchBox,
} from "../components/useAddressFilters";
import {
  SidePanelHeader,
  UnsavedPanelGuard,
  useSidePanel,
} from "../components/SidePanel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { getApiError } from "../lib/api-error";
import { copyTextToClipboard } from "../lib/clipboard";
import { openLiveClass } from "../live/liveClassLink";
import { backToCall, useOnCall } from "../live/onCallSignal";
import {
  useCancelMeeting,
  useInviteToMeeting,
  useMeeting,
  useUpdateMeeting,
} from "../services/workshops";
import { useAuthStore } from "../store/auth.store";
import { StudentAvatar } from "../students/StudentAvatar";
import { SmallWindow } from "../tasks/SmallWindow";
import { TaskMenu } from "../tasks/TaskMenu";
import { taskFieldClasses } from "../tasks/taskPageStyles";
import {
  absoluteClassUrl,
  googleCalendarUrl,
  icsFile,
  icsFileName,
} from "./calendarLinks";
import {
  FEW_PEOPLE,
  Fact,
  FactButton,
  MenuAction,
  MenuNote,
  MORE_PEOPLE,
  noButton,
  panelButtonClasses,
  panelCardClasses,
  PanelLead,
  panelLineClasses,
  PanelPlace,
  PanelTabs,
  PanelWait,
  PersonRow,
  WindowButtons,
  type SayDone,
} from "./LivePanelParts";
import { LiveStatus } from "./LiveStatus";
import {
  clock,
  clockSpan,
  dayName,
  liveStateOf,
  type LiveState,
} from "./liveTimes";
import { MeetingChangeForm, useMeetingChange } from "./MeetingChangeForm";
import { accessMenu, NewMeetingForm } from "./NewMeetingForm";
import { PeoplePicker } from "./PeoplePicker";
import { useNow } from "./useNow";

export type MeetingTab = "details" | "people";

/** A meeting in the Live page's side panel: a new one, or an open one. */
export function MeetingPanel({
  meetingId,
  tab,
  onTab,
  position,
  canManage,
  say,
  onCreated,
  onCancelled,
}: {
  /** The meeting to show; "new" starts one. */
  meetingId: string;
  tab: MeetingTab;
  onTab: (tab: MeetingTab) => void;
  /** "2 of 9" in the list; none when it is not in it. */
  position: string | null;
  canManage: boolean;
  say: SayDone;
  onCreated: (meetingId: string) => void;
  /** The meeting was cancelled: close the panel. */
  onCancelled: () => void;
}) {
  const isNew = meetingId === "new";
  const existing = useMeeting(isNew ? null : meetingId);

  if (isNew) {
    return (
      <>
        <SidePanelHeader
          title={
            <span className="text-base font-semibold text-(--text)">
              New meeting
            </span>
          }
        />
        <NewMeetingForm
          onFailed={say}
          onCreated={(meeting) => {
            onCreated(meeting.workshop.id);
            say(
              meeting.workshop.sessions[0]?.liveState === "live" ||
                Date.parse(meeting.workshop.sessions[0]?.startsAt ?? "") <=
                  Date.now()
                ? "Your meeting is open. Copy the link"
                : "Meeting scheduled. Copy the link",
            );
          }}
        />
      </>
    );
  }
  return (
    <>
      <SidePanelHeader
        title={<PanelPlace noun="Meeting" position={position} />}
      />
      {existing.data ? (
        <MeetingView
          key={meetingId}
          meeting={existing.data}
          refetch={() => void existing.refetch()}
          tab={tab}
          onTab={onTab}
          canManage={canManage}
          say={say}
          onCancelled={onCancelled}
        />
      ) : existing.isError ? (
        <div className="p-5">
          <LoadError
            named
            subject="this meeting"
            error={existing.error}
            onRetry={() => void existing.refetch()}
          />
        </div>
      ) : (
        <PanelWait />
      )}
    </>
  );
}

function stateOf(meeting: Meeting, now: number): LiveState {
  const session = meeting.workshop.sessions.find(
    (item) => item.id === meeting.sessionId,
  );
  return liveStateOf(
    {
      status: meeting.workshop.status,
      session: session
        ? {
            startsAt: session.startsAt,
            endsAt: session.endsAt,
            delivery: session.delivery,
            state:
              session.liveState === "live" || session.liveState === "ended"
                ? session.liveState
                : workshopSessionState(
                    session.startsAt,
                    session.endsAt,
                    new Date(now),
                  ),
          }
        : null,
    },
    now,
  );
}

function MeetingView({
  meeting,
  refetch,
  tab,
  onTab,
  canManage,
  say,
  onCancelled,
}: {
  meeting: Meeting;
  refetch: () => void;
  tab: MeetingTab;
  onTab: (tab: MeetingTab) => void;
  canManage: boolean;
  say: SayDone;
  onCancelled: () => void;
}) {
  const navigate = useNavigate();
  const viewerId = useAuthStore((state) => state.user?.id);
  const { workshop, invitees } = meeting;
  const meetingId = workshop.id;
  const now = useNow(15_000);
  const state = stateOf(meeting, now);
  const over = state === "ended" || state === "cancelled";
  const canJoin = state === "live" || state === "soon";
  const onCall = useOnCall()?.sessionId === meeting.sessionId;
  const session = workshop.sessions.find(
    (item) => item.id === meeting.sessionId,
  );
  const link = absoluteClassUrl(meeting.joinPath);
  const own = workshop.host.userId === viewerId;
  const update = useUpdateMeeting();
  const cancel = useCancelMeeting();
  const cancelledRef = useRef(false);
  const change = useMeetingChange(meeting, { refetch, say });
  // Typed before a reload: the window with it is open again.
  const [open, setOpen] = useState<"change" | "cancel" | null>(() =>
    change.changed ? "change" : null,
  );
  const [calendars, setCalendars] = useState(false);
  // It needs a phone's whole height.
  const { raise, lower } = useSidePanel();
  useEffect(() => {
    if (open !== "change") return;
    raise();
    return lower;
  }, [open, raise, lower]);
  const [copied, setCopied] = useState(false);
  const buttonsRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const failed = (error: unknown) =>
    say(getApiError(error).message || "Couldn't save it.");
  const canChange = meeting.canChange && canManage && !over;
  const told = invitees.filter((person) => !person.declined).length;

  const openWindow = (name: "change" | "cancel") => {
    // Both say how many are told: ask again who the guests are.
    refetch();
    setOpen(name);
  };
  const onWindow = (name: "change" | "cancel") => (next: boolean) => {
    if (next) return openWindow(name);
    setOpen(null);
    moreRef.current?.focus();
  };
  const copy = async () => {
    if (!(await copyTextToClipboard(link))) return say("Couldn't copy it.");
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };
  const event = session && {
    title: workshop.title,
    startsAt: session.startsAt,
    endsAt: calendarEndsAt(session.startsAt, session.endsAt),
    url: link,
  };
  const guests =
    told < invitees.length
      ? `${told} ${told === 1 ? "guest is" : "guests are"}`
      : told === 1
        ? "The guest is"
        : `The ${told} guests are`;

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-4.5 overflow-x-hidden overflow-y-auto overscroll-contain px-5 pt-4.5 pb-6 max-sm:px-4">
      <UnsavedPanelGuard
        // A save goes on when the meeting starts and its time no longer counts.
        unsaved={(!over && change.changed) || change.pending}
        // Cancelled: nothing typed counts any more.
        allows={() => cancelledRef.current}
        {...(change.pending
          ? {
              title: "Still saving",
              description:
                "Leaving does not stop it: the change may still be saved and the guests told.",
            }
          : {})}
      />
      <PanelLead
        picture={{
          kind: "meeting",
          coverUrl: workshop.coverUrl,
          title: workshop.title,
        }}
        line={`Meeting by ${own ? "you" : workshop.host.name}`}
        onFailed={say}
        onPicture={
          canChange
            ? (cover) => {
                const back = {
                  coverMediaId: workshop.coverMediaId,
                  coverUrl: workshop.coverUrl,
                };
                update.mutate(
                  { meetingId, payload: cover },
                  {
                    onSuccess: () =>
                      say("Picture changed.", () =>
                        update.mutateAsync({ meetingId, payload: back }),
                      ),
                    onError: failed,
                  },
                );
              }
            : undefined
        }
      />

      {over ? null : (
        <div ref={buttonsRef} className="flex gap-2.5">
          <Button
            motion="static"
            elevation="flat"
            className={panelButtonClasses}
            onClick={() =>
              onCall
                ? backToCall(
                    meeting.workshop.slug,
                    meeting.sessionId,
                    (to) => void navigate(to),
                  )
                : openLiveClass(meeting.joinPath, (to) => void navigate(to))
            }
          >
            <VideoCamera size={18} aria-hidden="true" />
            {onCall ? "Back to call" : canJoin ? "Join now" : "Open room"}
          </Button>
          <Button
            motion="static"
            variant="quiet"
            className={panelButtonClasses}
            onClick={() => void copy()}
          >
            {copied ? (
              <Check size={18} weight="bold" aria-hidden="true" />
            ) : (
              <Copy size={18} aria-hidden="true" />
            )}
            {copied ? "Copied" : "Copy link"}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              ref={moreRef}
              aria-label="More for this meeting"
              title="More"
              className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-xl border-0 bg-(--surface-strong) text-(--text-secondary) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
            >
              <DotsThree size={20} weight="bold" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-60">
              {event ? (
                <MenuAction
                  icon={CalendarPlus}
                  label="Add to calendar"
                  onPick={() => setCalendars(true)}
                />
              ) : null}
              {canChange ? (
                <>
                  <MenuAction
                    icon={PencilSimple}
                    label="Change name or time"
                    onPick={() => openWindow("change")}
                  />
                  <MenuAction
                    icon={CalendarX}
                    label="Cancel meeting"
                    danger
                    onPick={() => openWindow("cancel")}
                  />
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
          {event ? (
            <DropdownMenu open={calendars} onOpenChange={setCalendars}>
              <DropdownMenuTrigger render={noButton} />
              <DropdownMenuContent
                anchor={moreRef}
                finalFocus={moreRef}
                aria-label="Add to calendar"
                className="min-w-60"
              >
                {(
                  [
                    ["Google Calendar", googleCalendarUrl(event)],
                    ["Outlook", null],
                    ["Apple or another calendar", null],
                  ] as const
                ).map(([name, page]) => (
                  <DropdownMenuItem
                    key={name}
                    className="min-h-10 gap-2.5 font-semibold"
                    render={
                      page ? (
                        <a
                          href={page}
                          target="_blank"
                          rel="noopener noreferrer"
                        />
                      ) : (
                        // Both open the same file.
                        <a
                          href={`data:text/calendar;charset=utf-8,${encodeURIComponent(icsFile(event, `${meeting.sessionId}@veolms`))}`}
                          download={icsFileName(event)}
                        />
                      )
                    }
                  >
                    <CalendarPlus size={17} aria-hidden="true" />
                    {name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {canChange ? (
            <>
              <SmallWindow
                anchor={buttonsRef}
                open={open === "change"}
                onOpenChange={onWindow("change")}
                busy={change.pending}
                stays
                icon={PencilSimple}
                title="Change meeting"
                line="The link stays the same."
                trigger={noButton}
              >
                {() => (
                  <MeetingChangeForm
                    change={change}
                    onClose={() => onWindow("change")(false)}
                  />
                )}
              </SmallWindow>
              <SmallWindow
                anchor={buttonsRef}
                open={open === "cancel"}
                onOpenChange={onWindow("cancel")}
                stays
                icon={CalendarX}
                danger
                title="Cancel this meeting?"
                line={[
                  told
                    ? `${guests} told once, and it leaves their calendar.`
                    : null,
                  state === "live" ? "The call ends for everyone." : null,
                  "The link stops working.",
                ]
                  .filter(Boolean)
                  .join(" ")}
                trigger={noButton}
              >
                {() => (
                  <WindowButtons
                    no="Keep it"
                    yes="Cancel meeting"
                    danger
                    onNo={() => onWindow("cancel")(false)}
                    onYes={() => {
                      // Out of the way first: closing it and the panel at
                      // once would leave the panel open.
                      setOpen(null);
                      cancel.mutate(meetingId, {
                        onSuccess: () => {
                          cancelledRef.current = true;
                          onCancelled();
                        },
                        onError: (error) =>
                          say(
                            getApiError(error).message || "Couldn't cancel it.",
                          ),
                      });
                    }}
                  />
                )}
              </SmallWindow>
            </>
          ) : null}
        </div>
      )}

      <PanelTabs
        value={tab}
        onChange={onTab}
        tabs={[
          { id: "details", label: "Details", icon: Info, tone: "text-sky-500" },
          {
            id: "people",
            label: "People",
            icon: Users,
            tone: "text-teal-500",
            count: invitees.length,
          },
        ]}
      />
      <div
        role="tabpanel"
        id="live-tab-panel"
        aria-labelledby={`live-tab-${tab}`}
        className="grid grid-cols-[minmax(0,1fr)] gap-3"
      >
        {tab === "people" ? (
          <MeetingPeople
            meeting={meeting}
            canAdd={canManage && !over}
            canRemove={canChange}
            say={say}
          />
        ) : (
          <>
            <div className={panelCardClasses}>
              <Fact label="Status" icon={<LiveStatus state={state} iconOnly />}>
                <LiveStatus state={state} wordOnly />
              </Fact>
              {session
                ? (() => {
                    const when =
                      state === "live"
                        ? `Since ${clock(session.startsAt)}`
                        : `${dayName(session.startsAt, now)}, ${clockSpan(session.startsAt, session.endsAt)}`;
                    const icon = <CalendarBlank size={18} aria-hidden="true" />;
                    return canChange ? (
                      <FactButton
                        label="When"
                        icon={icon}
                        aria-label={`When: ${when}. Change`}
                        onClick={() => openWindow("change")}
                        end={<PencilSimple size={16} aria-hidden="true" />}
                      >
                        {when}
                      </FactButton>
                    ) : (
                      <Fact label="When" icon={icon}>
                        {when}
                      </Fact>
                    );
                  })()
                : null}
              <Fact
                label="Host"
                icon={
                  <StudentAvatar
                    name={workshop.host.name}
                    src={workshop.host.avatarUrl}
                    size={24}
                  />
                }
              >
                {own ? "You" : workshop.host.name}
              </Fact>
              <CanJoin
                meeting={meeting}
                canChange={canManage && !over}
                say={say}
              />
              <Fact label="Seats" icon={<Users size={18} aria-hidden="true" />}>
                Up to {session?.liveSeatCap ?? MEETING_DEFAULT_SEATS} people
              </Fact>
              {over ? null : (
                <FactButton
                  label="Link"
                  icon={<LinkSimple size={18} aria-hidden="true" />}
                  aria-label="Copy the link"
                  onClick={() => void copy()}
                  end={
                    copied ? (
                      <Check size={16} weight="bold" aria-hidden="true" />
                    ) : (
                      <Copy size={16} aria-hidden="true" />
                    )
                  }
                >
                  <span className="block truncate">
                    {link.replace(/^https?:\/\//u, "")}
                  </span>
                </FactButton>
              )}
            </div>
            {over ? null : (
              <p className="m-0 text-[0.8125rem]/5 text-(--muted)">
                {canChange
                  ? "The room opens in the browser. Nobody has to install anything."
                  : `Only ${workshop.host.name.split(" ")[0]} can change or cancel it.`}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function CanJoin({
  meeting,
  canChange,
  say,
}: {
  meeting: Meeting;
  canChange: boolean;
  say: SayDone;
}) {
  const update = useUpdateMeeting();
  const { id: meetingId, linkAccess } = meeting.workshop;
  const now = accessMenu.options.find(({ value }) => value === linkAccess)!;
  if (!canChange)
    return (
      <Fact label="Can join" icon={now.icon}>
        {now.label}
      </Fact>
    );
  return (
    <TaskMenu
      {...accessMenu}
      value={linkAccess}
      onPick={(next) =>
        update.mutate(
          { meetingId, payload: { linkAccess: next } },
          {
            onSuccess: () =>
              say(
                next === "anyone"
                  ? "Anyone with the link can join now."
                  : "Only the people you add can join now.",
                () =>
                  update.mutateAsync({ meetingId, payload: { linkAccess } }),
              ),
            onError: (error) =>
              say(getApiError(error).message || "Couldn't save it."),
          },
        )
      }
      trigger={
        <FactButton
          label="Can join"
          icon={now.icon}
          aria-label={`Who can join: ${now.label}`}
          aria-disabled={update.isPending || undefined}
          end={<CaretDown size={14} aria-hidden="true" />}
        >
          {now.label}
        </FactButton>
      }
    />
  );
}

function MeetingPeople({
  meeting,
  canAdd,
  canRemove,
  say,
}: {
  meeting: Meeting;
  canAdd: boolean;
  canRemove: boolean;
  say: SayDone;
}) {
  const meetingId = meeting.workshop.id;
  const [address, setAddress] = useAddressFilters([ADDRESS_KEYS.person]);
  const searchBox = useSearchBox(address.pq.trim(), (pq) => setAddress({ pq }));
  const [shown, setShown] = useState(FEW_PEOPLE);
  const [adds, setAdds] = useState(false);
  const [removes, setRemoves] = useState<string | null>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const invite = useInviteToMeeting();
  const update = useUpdateMeeting();
  const needle = searchBox.text.trim().toLowerCase();
  useEffect(() => setShown(FEW_PEOPLE), [needle]);
  const people = meeting.invitees.filter((person) =>
    `${person.name} ${person.email ?? ""}`.toLowerCase().includes(needle),
  );
  const left = people.length - shown;
  const removing = meeting.invitees.find((person) => person.userId === removes);

  return (
    <>
      <div ref={searchRef} className="flex gap-2.5">
        <label
          className={`${taskFieldClasses} flex min-w-0 items-center gap-2.5`}
        >
          <MagnifyingGlass
            size={16}
            aria-hidden="true"
            className="shrink-0 text-(--muted)"
          />
          <input
            type="search"
            value={searchBox.text}
            onChange={(event) => searchBox.type(event.target.value)}
            placeholder="Search people"
            aria-label="Search people"
            autoComplete="off"
            className="native-search-clear-hidden h-10 min-w-0 flex-1 border-0 bg-transparent p-0 text-base! text-(--text) outline-none placeholder:text-(--muted) min-[781px]:text-sm!"
          />
        </label>
        {canAdd ? (
          <SmallWindow
            open={adds}
            onOpenChange={(next) => {
              invite.reset();
              setAdds(next);
            }}
            busy={invite.isPending}
            icon={UserPlus}
            title="Add people"
            line="Everybody added gets a notice in the app."
            trigger={
              <button
                type="button"
                aria-label="Add people"
                title="Add people"
                className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-xl border-0 bg-(--surface-strong) text-(--text) hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
              >
                <UserPlus size={18} aria-hidden="true" />
              </button>
            }
          >
            {(shut) => (
              <PeoplePicker
                already={[
                  meeting.workshop.host.userId,
                  ...meeting.invitees.map((person) => person.userId),
                ]}
                notify="calendar"
                busy={invite.isPending}
                error={invite.error?.message}
                onCancel={shut}
                onDone={(added, notify) =>
                  invite.mutate(
                    {
                      meetingId,
                      userIds: added.map((person) => person.userId),
                      notify,
                    },
                    {
                      onSuccess: () => {
                        shut();
                        say(
                          `${added.length === 1 ? "1 person" : `${added.length} people`} added and told.`,
                        );
                      },
                    },
                  )
                }
              />
            )}
          </SmallWindow>
        ) : null}
      </div>
      <div className={panelCardClasses}>
        <ul aria-label="People" className="m-0 list-none p-0">
          {people.slice(0, shown).map((person) => (
            <PersonRow
              key={person.userId}
              person={person}
              word={{
                line: person.email ?? null,
                end: person.declined ? "Not going" : null,
              }}
              menu={
                canRemove ? (
                  <>
                    <MenuAction
                      icon={Trash}
                      danger
                      label="Remove from the meeting"
                      onPick={() => setRemoves(person.userId)}
                    />
                    <MenuNote>They are not told.</MenuNote>
                  </>
                ) : null
              }
            />
          ))}
        </ul>
        {people.length === 0 ? (
          <p className="m-0 px-3.5 py-5 text-sm text-(--muted)">
            {meeting.invitees.length
              ? "Nobody fits this."
              : canAdd
                ? "Nobody is added yet. Share the link, or add people here."
                : "Nobody was added."}
          </p>
        ) : null}
        {left > 0 ? (
          <button
            type="button"
            onClick={() => setShown(shown + MORE_PEOPLE)}
            className={`flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-none! border-0 border-t bg-transparent text-sm! font-semibold! text-(--text-secondary) hover:bg-(--hover) ${panelLineClasses}`}
          >
            Show {Math.min(left, MORE_PEOPLE)} more
            <CaretDown size={14} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <SmallWindow
        anchor={searchRef}
        open={Boolean(removing)}
        onOpenChange={(next) => {
          if (!next) setRemoves(null);
        }}
        busy={update.isPending}
        icon={Trash}
        danger
        title={`Remove ${removing?.name ?? "them"}?`}
        line="They are not told. To bring them back you invite them again, and they hear of it."
        trigger={noButton}
      >
        {(shut) => (
          <WindowButtons
            no="Keep"
            yes={update.isPending ? "Removing…" : "Remove"}
            danger
            busy={update.isPending}
            onNo={shut}
            onYes={() =>
              update.mutate(
                { meetingId, payload: { removeUserIds: [removes!] } },
                {
                  onSuccess: () => {
                    say(`${removing?.name ?? "Guest"} removed.`);
                    setRemoves(null);
                  },
                  onError: (error) => {
                    setRemoves(null);
                    say(getApiError(error).message || "Couldn't remove them.");
                  },
                },
              )
            }
          />
        )}
      </SmallWindow>
    </>
  );
}
