import { lazy, Suspense, useEffect, useRef } from "react";
import { useSearchParams } from "react-router";
import { useItemNavigate } from "../navigation/useItemNavigate";
import {
  WORKSHOP_SEARCH_MAX,
  workshopTimelineStates,
  type WorkshopTimelineItem,
  type WorkshopTimelineState,
} from "@veolms/contracts";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { fullId, shortId } from "../components/addressIds";
import { Button } from "../components/Button";
import { ElevatedCard } from "../components/ElevatedCard";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { PageHeading } from "../components/PageHeading";
import { SidePanel, SidePanelHeader } from "../components/SidePanel";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
import {
  ADDRESS_KEYS,
  readSelection,
  useAddressFilters,
  useSearchBox,
  writeSelection,
} from "../components/useAddressFilters";
import { beneathBackEntry, isItemClosing } from "../navigation/useBackDismiss";
import { useCurrentUser } from "../services/auth";
import { useCapabilities } from "../services/authorization";
import { useWorkshopTimeline } from "../services/workshops";
import { searchAfterClear } from "../hooks/usePageSearchShortcut";
import { useCompactList } from "../coupons/useCompactList";
import {
  getApplicationScrollElement,
  scrollApplicationTo,
} from "../shell/applicationScroll";
import { useExtensionPageSidebarPreferences } from "../shell/extensionPageOutlet";
import { getNavigationIconColor } from "../shell/navigation";
import { useAuthStore } from "../store/auth.store";
import type { NavigateTo } from "../routing/navigation";
import { useReturnAddress } from "../routing/sectionReturn";
import { WorkshopsAccessDenied } from "./WorkshopsAccessDenied";
import { LiveList, LiveListSkeleton } from "./LiveList";
import { sessionAhead } from "./liveTimes";
import {
  LiveBoxes,
  LiveKindSwitch,
  LiveSearchBox,
  LiveStatusFilter,
} from "./LiveTopParts";
import { MeetingPanel } from "./MeetingPanel";
import { LiveBar } from "./LiveBar";
import type { LiveKind } from "./LivePageParts";
import { useLiveNotice } from "./LivePanelParts";
import { useNow } from "./useNow";
import { workshopEditPath } from "./workshopHelpers";

const ADDRESS_NAMES = [
  ADDRESS_KEYS.kind,
  ADDRESS_KEYS.status,
  ADDRESS_KEYS.exceptStatus,
  ADDRESS_KEYS.search,
  ADDRESS_KEYS.tab,
  ADDRESS_KEYS.person,
  ADDRESS_KEYS.way,
  ADDRESS_KEYS.exceptWay,
] as const;
/** These go with the open item. */
const NO_PART = { tab: "", pq: "", way: "", xw: "" };
const NO_STATUS = { status: "", xs: "" };
/** What the page's old tabs were called in the address. */
const OLD_STATUS: Record<string, string> = { past: "ended", drafts: "draft" };
/** A meeting is never a draft, and a cancelled one is in no list. */
const MEETING_STATES = workshopTimelineStates.filter(
  (state) => state !== "draft" && state !== "cancelled",
);
const WORKSHOP_TABS = ["details", "people", "recordings", "edit"] as const;

/** Tells an open meeting's panel from a workshop's. */
const MEETING_PREFIX = "meeting:";

// The form brings the text editor; learners share this page's code.
const WorkshopPanel = lazy(() =>
  import("./WorkshopPanel").then((module) => ({
    default: module.WorkshopPanel,
  })),
);

export interface WorkshopsAdminPageProps {
  /** The workshop open in the panel, "create" for a new one. */
  openWorkshop?: string | null;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}

export function WorkshopsAdminPage({
  openWorkshop = null,
  onNavigatePage,
  setNotice,
}: WorkshopsAdminPageProps) {
  const { data: authUser, isFetched: authUserFetched } = useCurrentUser();
  const storeUser = useAuthStore((state) => state.user);
  const isAuthReady = Boolean(storeUser) || authUserFetched;
  const user = authUserFetched ? authUser : storeUser;
  const { can } = useCapabilities({ enabled: Boolean(user) });
  const canRead = Boolean(
    user && (can("workshop.read") || can("workshop.manage")),
  );
  const canManage = Boolean(user && can("workshop.manage"));

  // Opening adds a step for Back; moving on and closing replace it.
  const navigateItem = useItemNavigate();
  const [searchParams] = useSearchParams();
  // "new" for a new one; a workshop has an address of its own.
  const named = openWorkshop ? null : searchParams.get("meeting");
  const meeting = named === null ? null : fullId(named);
  const workshopId = openWorkshop === "create" ? null : openWorkshop;
  const path = workshopId ? workshopEditPath(workshopId) : "/workshops";
  // Meetings or Workshops, the status, the search and the open workshop's tab are
  // kept in the address: Back, a reload, a shared link and the menu bring the
  // same view back.
  const [address, setAddress] = useAddressFilters(ADDRESS_NAMES, {
    path,
    // Pressing Live keeps the filters; with a meeting open it has to close it,
    // and both are at /workshops, so there it opens Live afresh.
    list: meeting ? "" : "/workshops",
  });
  const kind: LiveKind =
    address.kind === "workshops" || address.kind === "meetings"
      ? address.kind
      : openWorkshop
        ? "workshops"
        : "meetings";
  // A saved link to a workshop names no view: the menu still has to lead back
  // to Workshops. With all the values, so that it is written after the filters.
  useReturnAddress(
    {
      ...address,
      kind: openWorkshop ? kind : address.kind,
      meeting: meeting === "new" ? null : named,
    },
    { path },
  );
  const workshopTab =
    // "attendance" is what People was called in older links.
    address.tab === "attendance"
      ? "people"
      : (WORKSHOP_TABS.find((value) => value === address.tab) ?? "details");
  // The tab goes with its panel.
  const hasPart = Boolean(
    address.tab || address.pq || address.way || address.xw,
  );
  useEffect(() => {
    if (!openWorkshop && !meeting && hasPart) setAddress(NO_PART);
  }, [openWorkshop, meeting, hasPart, setAddress]);
  const search = address.q.trim().slice(0, WORKSHOP_SEARCH_MAX).trim();
  const searchBox = useSearchBox(search, (q) => setAddress({ q }));
  const itemKind = kind === "meetings" ? "meeting" : "workshop";
  const states = kind === "meetings" ? MEETING_STATES : workshopTimelineStates;
  const status = readSelection(
    OLD_STATUS[address.status] ?? address.status,
    address.xs,
    states,
  );
  const narrowed = Boolean(search) || status.selected.length > 0;
  const timeline = useWorkshopTimeline({
    kind: itemKind,
    ...(search ? { search } : {}),
    ...(status.selected.length > 0
      ? {
          status: status.selected as WorkshopTimelineState[],
          statusMode: status.mode,
        }
      : {}),
    enabled: canRead,
  });
  const openId = openWorkshop ?? meeting;
  const now = useNow(15_000);
  const loaded = (timeline.data?.pages ?? []).flatMap((page) => page.items);
  // One that ends, or moves, between two parts comes with both: the later one
  // is where it is now.
  const newest = new Map(loaded.map((item) => [item.id, item]));
  const items = loaded.filter((item) => newest.get(item.id) === item);
  // One that has just ended says so at once; the next answer moves it down.
  const justOver = items.filter(
    (item) =>
      item.status === "published" &&
      item.session &&
      item.session.state !== "ended" &&
      !sessionAhead(item, now),
  ).length;
  const { refetch } = timeline;
  useEffect(() => {
    if (justOver > 0) void refetch();
  }, [justOver, refetch]);
  const total = timeline.data?.pages.at(-1)?.total;
  // One that moved up meanwhile was passed over: read all parts again.
  const gap =
    total !== undefined && !timeline.hasNextPage && items.length < total;
  useEffect(() => {
    if (gap) void refetch();
  }, [gap, refetch]);
  // Each kind has its own status: the other's waits here while this one shows.
  const statuses = useRef({ meetings: NO_STATUS, workshops: NO_STATUS });
  useEffect(() => {
    statuses.current[kind] = { status: address.status, xs: address.xs };
  }, [kind, address.status, address.xs]);
  // The list's view goes along; the open item and its tab are set anew.
  const show = (
    to: string,
    {
      view = kind,
      meetingId,
      tab,
      closes = false,
    }: {
      view?: LiveKind;
      meetingId?: string;
      tab?: string;
      closes?: boolean;
    } = {},
  ) => {
    const query = new URLSearchParams(window.location.search);
    query.delete("meeting");
    for (const name of Object.keys(NO_PART)) query.delete(name);
    if (tab) query.set("tab", tab);
    // "Meetings" is what /workshops opens on. A workshop's address names its
    // view, so that the menu can lead back to the list it was opened from.
    if (view === "meetings" && to === "/workshops") query.delete("kind");
    else query.set("kind", view);
    if (view !== kind)
      for (const [name, value] of Object.entries(statuses.current[view])) {
        if (value) query.set(name, value);
        else query.delete(name);
      }
    if (meetingId) query.set("meeting", shortId(meetingId));
    navigateItem(`${to}${query.size ? `?${query}` : ""}`, {
      open: Boolean(openWorkshop ?? meeting),
      closes,
      // These go with the item; the rest of the address stays on the list.
      own: ["meeting", ...Object.keys(NO_PART)],
    });
  };
  const switchKind = (next: LiveKind) =>
    setAddress({
      kind: next === "meetings" ? "" : next,
      ...statuses.current[next],
    });
  // An open item goes with its kind: it closes first, which may ask and be
  // refused, and leads back to the list it was opened from.
  const nextKind = useRef<LiveKind | null>(null);
  const close = () => {
    nextKind.current = null;
    show("/workshops", { closes: true });
  };
  const setKind = (next: LiveKind) => {
    // Pressed again while the item still closes: the last one counts.
    if (next === (nextKind.current ?? kind)) return;
    if (!openId) return switchKind(next);
    close();
    nextKind.current = next;
  };
  useEffect(() => {
    const next = nextKind.current;
    if (openId || !next) return;
    nextKind.current = null;
    if (next !== kind) switchKind(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);
  const showWorkshop = (id: string, tab?: string) =>
    show(id === "create" ? "/workshops/new" : workshopEditPath(id), {
      view: "workshops",
      tab,
    });
  const showMeeting = (id: string, tab?: string) =>
    show("/workshops", { view: "meetings", meetingId: id, tab });
  const openNewMeeting = () => showMeeting("new");
  const openCreate = () => showWorkshop("create");
  const openItem = (item: WorkshopTimelineItem, tab?: string) =>
    item.kind === "meeting"
      ? showMeeting(item.id, tab)
      : showWorkshop(item.id, tab);

  // Just after closing, the page still draws the item: the press opens it.
  const stillOpen = () =>
    !isItemClosing() &&
    (meeting
      ? new URLSearchParams(window.location.search).has("meeting")
      : window.location.pathname !== "/workshops");

  const { say, notice } = useLiveNotice();
  const newMeetingRef = useRef<HTMLButtonElement>(null);
  // Cancelled or deleted, its row goes too, and the keyboard with it.
  const goneRef = useRef<string | null>(null);
  useEffect(() => {
    if (!goneRef.current || openId) return;
    if (items.some(({ id }) => id === goneRef.current)) return;
    goneRef.current = null;
    if (document.activeElement === document.body)
      newMeetingRef.current?.focus({ preventScroll: true });
  });
  // A sheet or slide-over shuts the page off, to a screen reader too: the
  // message, and its Undo, then go inside it.
  const covered = useSidePanelVariant() !== "desktop" && openId !== null;
  const { ref, filterBarRef, compact } = useCompactList();
  const color = getNavigationIconColor(
    "Live",
    useExtensionPageSidebarPreferences(),
  );

  if (!isAuthReady) {
    return (
      <main className="mx-auto w-full max-w-[1320px]">
        <CenteredLoadingSpinner
          label="Loading workshops"
          className="min-h-52 py-24"
        />
      </main>
    );
  }

  if (!canRead || (openWorkshop === "create" && !canManage)) {
    return <WorkshopsAccessDenied onNavigatePage={onNavigatePage} />;
  }

  const openIndex = items.findIndex(({ id }) => id === openId);
  const stepTo = (index: number) => {
    const item = items[index];
    // The next one opens on the same part.
    if (item) openItem(item, address.tab === "edit" ? "" : address.tab);
  };
  const showsMeeting = meeting !== null && (canManage || meeting !== "new");

  const head = timeline.data?.pages[0];
  const clear = () => {
    searchAfterClear();
    searchBox.type("");
    setAddress({ q: "", ...NO_STATUS });
  };
  const statusFilter = (
    <LiveStatusFilter
      states={states}
      counts={head?.counts[itemKind]}
      value={status}
      compact={compact}
      onChange={(next) => {
        const { chosen, except } = writeSelection(next);
        setAddress({ status: chosen, xs: except });
      }}
    />
  );
  const actions = (
    <div className="flex shrink-0 gap-2.5 max-[350px]:gap-1.75">
      {(
        [
          ["meetings", "New meeting", "Meeting", openNewMeeting],
          ["workshops", "Create workshop", "Workshop", openCreate],
        ] as const
      ).map(([of, label, short, open]) => {
        const AddIcon = of === "meetings" && !compact ? VideoCamera : Plus;
        return (
          <Button
            key={of}
            ref={of === "meetings" ? newMeetingRef : undefined}
            motion="static"
            elevation="flat"
            variant={kind === of ? "primary" : "quiet"}
            aria-label={label}
            className={`h-11! rounded-xl! text-sm! font-semibold! ${compact ? "gap-1.5! px-3! max-[350px]:px-2.25! max-[350px]:[&_svg]:hidden" : ""}`}
            onClick={open}
          >
            <AddIcon size={16} weight="bold" aria-hidden="true" />
            {compact ? short : label}
          </Button>
        );
      })}
    </div>
  );

  return (
    <main
      ref={ref}
      className="@container mx-auto flex w-full max-w-[1800px] min-w-0 flex-col"
      aria-labelledby="workshops-page-title"
    >
      <LiveBar
        compact={compact}
        onClosed={() => newMeetingRef.current?.focus()}
        onOpen={(card) =>
          card.kind === "meeting" ? showMeeting(card.id) : showWorkshop(card.id)
        }
      />
      <div className="mb-4 flex items-start justify-between gap-4 max-[350px]:gap-2">
        <PageHeading
          id="workshops-page-title"
          title="Live"
          copyClassName={`min-w-0 flex-1 ${compact ? "[&>p]:hidden" : "[&>p]:whitespace-nowrap"}`}
          icon={
            <VideoCamera
              size={28}
              weight="fill"
              aria-hidden="true"
              style={{ color }}
              className="shrink-0"
            />
          }
          description="Meetings with your team and learners, and the workshops you run."
        />
        {canManage ? actions : null}
      </div>

      <LiveBoxes counts={head?.counts} />

      <div
        className={`mb-4 flex justify-between gap-2.5 ${compact ? "flex-col" : "items-center"}`}
      >
        <LiveKindSwitch
          value={kind}
          counts={head?.counts}
          compact={compact}
          onChange={setKind}
        />
        <div
          ref={filterBarRef}
          className="flex min-w-0 flex-1 items-center justify-end gap-2.5"
        >
          {compact ? null : statusFilter}
          <LiveSearchBox
            value={searchBox.text}
            label={kind === "meetings" ? "Search meetings" : "Search workshops"}
            compact={compact}
            found={narrowed ? total : undefined}
            onChange={searchBox.type}
            onClear={clear}
          />
          {compact ? statusFilter : null}
        </div>
      </div>

      <ElevatedCard as="section" className="overflow-clip">
        {timeline.isPending ? (
          <LiveListSkeleton rows={4} compact={compact} />
        ) : total === undefined ? (
          <ListWords
            title={`The ${kind} could not be loaded`}
            body={timeline.error?.message || "Try again in a moment."}
            action={["Try again", () => void timeline.refetch()]}
          />
        ) : total > 0 ? (
          <LiveList
            label={kind === "meetings" ? "Meetings" : "Workshops"}
            now={now}
            viewerId={user?.id}
            compact={compact}
            openId={openId}
            onOpen={(item) =>
              // Pressed again it closes; its form goes back to the workshop.
              item.id === openId && address.tab !== "edit" && stillOpen()
                ? close()
                : openItem(item)
            }
            onReveal={revealInList}
            items={items}
            total={total}
            hasMore={timeline.hasNextPage}
            loadingMore={timeline.isFetchingNextPage}
            moreFailed={timeline.isFetchNextPageError}
            onMore={() => void timeline.fetchNextPage()}
          />
        ) : narrowed ? (
          <ListWords
            title={`Nothing found in ${kind === "meetings" ? "Meetings" : "Workshops"}`}
            body="Clear the search and the status to see everything."
            action={["Clear", clear]}
          />
        ) : (
          <ListWords
            title={`No ${kind} yet`}
            body={
              kind === "meetings"
                ? "Press New meeting to get a link in one step."
                : "Create one, add the days, and publish it when it is ready."
            }
          />
        )}
      </ElevatedCard>

      <SidePanel
        itemId={showsMeeting ? `${MEETING_PREFIX}${meeting}` : openWorkshop}
        noun={meeting ? "meeting" : "workshop"}
        storageKey="veolms-live-panel-width"
        onTablet="narrow"
        onClose={close}
        onStay={() => {
          nextKind.current = null;
        }}
        onReopen={(id) =>
          id.startsWith(MEETING_PREFIX)
            ? showMeeting(id.slice(MEETING_PREFIX.length))
            : showWorkshop(id)
        }
        step={
          openWorkshop === "create" ||
          meeting === "new" ||
          (openWorkshop && address.tab === "edit")
            ? undefined
            : {
                hasPrev: openIndex > 0,
                hasNext: openIndex >= 0 && openIndex < items.length - 1,
                onPrev: () => stepTo(openIndex - 1),
                onNext: () => stepTo(openIndex + 1),
              }
        }
      >
        {showsMeeting ? (
          <MeetingPanel
            key={meeting}
            meetingId={meeting}
            tab={address.tab === "people" ? "people" : "details"}
            onTab={(next) =>
              setAddress({ tab: next === "details" ? "" : next })
            }
            position={
              openIndex < 0 ? null : `${openIndex + 1} of ${items.length}`
            }
            canManage={canManage}
            say={say}
            onCreated={(id) => beneathBackEntry(() => showMeeting(id))}
            onCancelled={() => {
              goneRef.current = meeting;
              say("Meeting cancelled");
              beneathBackEntry(close);
            }}
          />
        ) : openWorkshop ? (
          <Suspense
            fallback={
              <>
                <SidePanelHeader />
                <CenteredLoadingSpinner
                  label="Loading workshop"
                  className="py-24"
                />
              </>
            }
          >
            <WorkshopPanel
              key={openWorkshop}
              workshopId={openWorkshop}
              tab={workshopTab}
              onTab={(next) =>
                setAddress({ ...NO_PART, tab: next === "details" ? "" : next })
              }
              position={
                openIndex < 0 ? null : `${openIndex + 1} of ${items.length}`
              }
              canManage={canManage}
              say={say}
              onCreated={(id) => beneathBackEntry(() => showWorkshop(id))}
              onDeleted={() => {
                goneRef.current = openWorkshop;
                say("Workshop deleted.");
                beneathBackEntry(close);
              }}
            />
          </Suspense>
        ) : null}
        {covered ? notice : null}
      </SidePanel>
      {covered ? null : notice}
    </main>
  );
}

function ListWords({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: [label: string, run: () => void];
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-5 py-12 text-center">
      <p className="m-0 font-semibold [overflow-wrap:anywhere] text-(--text)">
        {title}
      </p>
      <p className="m-0 max-w-md text-sm text-(--muted)">{body}</p>
      {action ? (
        <Button
          variant="quiet"
          motion="static"
          className="mt-2"
          onClick={action[1]}
        >
          {action[0]}
        </Button>
      ) : null}
    </div>
  );
}

/** Stepped to with the panel's arrows: brought to the middle when not in view. */
function revealInList(item: HTMLElement | null) {
  if (!item) return;
  const scroller = getApplicationScrollElement();
  const view = scroller?.getBoundingClientRect() ?? {
    top: 0,
    bottom: window.innerHeight,
    height: window.innerHeight,
  };
  const rect = item.getBoundingClientRect();
  if (rect.top >= view.top && rect.bottom <= view.bottom) return;
  scrollApplicationTo({
    top:
      (scroller ? scroller.scrollTop : window.scrollY) +
      rect.top -
      view.top -
      (view.height - rect.height) / 2,
    behavior: "smooth",
  });
}
