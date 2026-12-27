import { lazy, Suspense, useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useItemNavigate } from "../navigation/useItemNavigate";
import type {
  WorkshopAdminListItem,
  WorkshopAdminTab,
} from "@veolms/contracts";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { VideoConferenceIcon as VideoConference } from "@phosphor-icons/react/VideoConference";
import { fullId, shortId } from "../components/addressIds";
import { Button } from "../components/Button";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { SidePanel, SidePanelHeader } from "../components/SidePanel";
import {
  ADDRESS_KEYS,
  useAddressFilters,
  useSearchBox,
} from "../components/useAddressFilters";
import { beneathBackEntry } from "../navigation/useBackDismiss";
import { useCurrentUser } from "../services/auth";
import { useCapabilities } from "../services/authorization";
import { useWorkshopsAdminList } from "../services/workshops";
import { useAuthStore } from "../store/auth.store";
import type { NavigateTo } from "../routing/navigation";
import { useReturnAddress } from "../routing/sectionReturn";
import { WorkshopsAccessDenied } from "./WorkshopsAccessDenied";
import { WorkshopsAdminList } from "./WorkshopsAdminList";
import { MeetingPanel } from "./MeetingPanel";
import { PageTopWorkshopStrip } from "../home/learner/LearnerWorkshopStrip";
import { WorkshopsAdminTabs } from "./WorkshopsAdminTabs";
import {
  LIVE_PAGE_CLASS,
  ListCardHeader,
  LiveKindTabs,
  LivePageHeader,
  LiveSearch,
  LiveToolbar,
  type LiveKind,
} from "./LivePageParts";
import { surfaceClass, workshopEditPath } from "./workshopHelpers";

const ADDRESS_NAMES = [
  ADDRESS_KEYS.kind,
  ADDRESS_KEYS.status,
  ADDRESS_KEYS.search,
  ADDRESS_KEYS.tab,
] as const;
/** The first of each is the default, which the address leaves out. */
const WORKSHOP_TABS = ["upcoming", "past", "drafts", "cancelled"] as const;
const EDITOR_TAB_IDS = ["details", "recordings", "attendance"] as const;

/** Tells an open meeting's panel from a workshop's. */
const MEETING_PREFIX = "meeting:";

// The form brings the text editor; learners share this page's code.
const WorkshopForm = lazy(() =>
  import("./WorkshopForm").then((module) => ({ default: module.WorkshopForm })),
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
  // Meetings or Workshops, the tab, the search and the open workshop's tab are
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
  const setKind = (next: LiveKind) =>
    setAddress({
      kind: next === "meetings" && !openWorkshop ? "" : next,
    });
  const workshopTab =
    WORKSHOP_TABS.find((value) => value === address.status) ?? "upcoming";
  const tab: WorkshopAdminTab = kind === "meetings" ? "meetings" : workshopTab;
  // A new one has only its setup until it is saved.
  const editorTab =
    (workshopId && EDITOR_TAB_IDS.find((value) => value === address.tab)) ||
    "details";
  // The workshop's tab goes with its panel.
  useEffect(() => {
    if (!openWorkshop && address.tab) setAddress({ tab: "" });
  }, [openWorkshop, address.tab, setAddress]);
  const search = address.q.trim();
  const searchBox = useSearchBox(search, (q) => setAddress({ q }));
  const list = useWorkshopsAdminList({ tab, search, enabled: canRead });
  // The list's view goes along; the open item and its tab are set anew.
  const show = (
    to: string,
    {
      view = kind,
      status,
      meetingId,
      closes = false,
    }: {
      view?: LiveKind;
      status?: string;
      meetingId?: string;
      closes?: boolean;
    } = {},
  ) => {
    const query = new URLSearchParams(window.location.search);
    query.delete("meeting");
    query.delete("tab");
    // "Meetings" is what /workshops opens on. A workshop's address names its
    // view, so that the menu can lead back to the list it was opened from.
    if (view === "meetings" && to === "/workshops") query.delete("kind");
    else query.set("kind", view);
    if (status) query.set("status", status);
    if (meetingId) query.set("meeting", shortId(meetingId));
    navigateItem(`${to}${query.size ? `?${query}` : ""}`, {
      open: Boolean(openWorkshop ?? meeting),
      closes,
      // These go with the item; the rest of the address stays on the list.
      own: ["meeting", "tab"],
    });
  };
  const close = () => show("/workshops", { closes: true });
  const showWorkshop = (id: string, status?: string) =>
    show(id === "create" ? "/workshops/new" : workshopEditPath(id), {
      view: "workshops",
      status,
    });
  const showMeeting = (id: string) =>
    show("/workshops", { view: "meetings", meetingId: id });
  // A new workshop is made by its first save, while it is typed: from then
  // on it has an address of its own, but its form is still the same one.
  const [madeHere, setMadeHere] = useState<{ id: string | null; n: number }>({
    id: null,
    n: 0,
  });
  const [lastOpen, setLastOpen] = useState(openWorkshop);
  if (openWorkshop !== lastOpen) {
    setLastOpen(openWorkshop);
    if (openWorkshop === "create") setMadeHere({ id: null, n: madeHere.n + 1 });
  }
  const newFormId = `new-${madeHere.n}`;
  const workshopPanelId =
    openWorkshop === "create" || (openWorkshop && openWorkshop === madeHere.id)
      ? newFormId
      : openWorkshop;

  const openNewMeeting = () => showMeeting("new");
  const openCreate = () => showWorkshop("create");
  const openItem = (item: WorkshopAdminListItem) =>
    item.kind === "meeting" ? showMeeting(item.id) : showWorkshop(item.id);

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

  const items = list.data?.items ?? [];
  const openIndex = items.findIndex(
    ({ id }) => id === (openWorkshop ?? meeting),
  );
  const stepTo = (index: number) => {
    const item = items[index];
    if (item) openItem(item);
  };
  const showsMeeting = meeting !== null && (canManage || meeting !== "new");

  return (
    <main className={LIVE_PAGE_CLASS} aria-labelledby="workshops-page-title">
      {onNavigatePage ? (
        <PageTopWorkshopStrip onNavigatePage={onNavigatePage} />
      ) : null}
      <LivePageHeader
        id="workshops-page-title"
        title="Live"
        description="Meetings with your team and learners, and the workshops you run. Start one, schedule one, join from here."
        actions={
          canManage ? (
            <>
              <Button
                variant={kind === "meetings" ? "primary" : "quiet"}
                onClick={openNewMeeting}
              >
                <VideoCamera size={16} weight="bold" />
                New meeting
              </Button>
              <Button
                variant={kind === "workshops" ? "primary" : "quiet"}
                onClick={openCreate}
              >
                <Plus size={16} weight="bold" />
                Create workshop
              </Button>
            </>
          ) : undefined
        }
      />

      <LiveToolbar
        tabs={
          <LiveKindTabs
            value={kind}
            onChange={setKind}
            meetings={list.data?.counts.meetings}
            workshops={list.data?.counts.upcoming}
          />
        }
        search={
          <LiveSearch
            value={searchBox.text}
            onChange={searchBox.type}
            label={kind === "meetings" ? "Search meetings" : "Search workshops"}
          />
        }
      />

      <section
        className={surfaceClass}
        aria-label={kind === "meetings" ? "Meetings" : "Workshops"}
      >
        <ListCardHeader
          title={kind === "meetings" ? "Meetings" : "Workshops"}
          description={
            kind === "meetings"
              ? "Quick calls: open one now or for later, and share the link."
              : "Scheduled live classes, with sign-ups, reminders and recordings."
          }
        />

        <WorkshopsAdminTabs
          activeTab={tab}
          onTabChange={(next) =>
            setAddress({ status: next === "upcoming" ? "" : next })
          }
          counts={list.data?.counts}
          tabIds={
            kind === "meetings"
              ? ["meetings"]
              : ["upcoming", "past", "drafts", "cancelled"]
          }
        />

        {list.isError ? (
          <div className="grid place-items-center p-6 text-center sm:p-12">
            <span className="flex size-10 items-center justify-center rounded-xl bg-rose-500/10 text-rose-500">
              <VideoConference size={22} weight="bold" />
            </span>
            <h3 className="mt-3 text-sm font-semibold">
              Could not load workshops
            </h3>
            <p className="mt-1 max-w-sm text-xs leading-5 text-(--muted)">
              {list.error?.message || "Try again in a moment."}
            </p>
            <div className="mt-4">
              <Button onClick={() => void list.refetch()}>Retry</Button>
            </div>
          </div>
        ) : (
          <WorkshopsAdminList
            items={items}
            tab={tab}
            search={search}
            isLoading={list.isLoading}
            canManage={canManage}
            openId={openWorkshop ?? meeting}
            onOpen={openItem}
            onCreate={canManage ? openCreate : undefined}
            onNewMeeting={canManage ? openNewMeeting : undefined}
          />
        )}
      </section>

      <SidePanel
        itemId={showsMeeting ? `${MEETING_PREFIX}${meeting}` : workshopPanelId}
        noun={meeting ? "meeting" : "workshop"}
        storageKey="veolms-live-panel-width"
        wideList
        onClose={close}
        onReopen={(id) =>
          id.startsWith(MEETING_PREFIX)
            ? showMeeting(id.slice(MEETING_PREFIX.length))
            : showWorkshop(id === newFormId ? (madeHere.id ?? "create") : id)
        }
        step={
          openWorkshop === "create" || meeting === "new"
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
            onCreated={(id) => beneathBackEntry(() => showMeeting(id))}
            onCancelled={() => {
              setNotice?.("Meeting cancelled.");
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
            <WorkshopForm
              key={workshopPanelId}
              workshopId={openWorkshop}
              editorTab={editorTab}
              onEditorTabChange={(next) =>
                setAddress({ tab: next === "details" ? "" : next })
              }
              onCreated={(id) => {
                setMadeHere((current) => ({ ...current, id }));
                // It is a draft until it is published: show it in the list.
                beneathBackEntry(() => showWorkshop(id, "drafts"));
              }}
              onDone={() => beneathBackEntry(close)}
              setNotice={setNotice}
            />
          </Suspense>
        ) : null}
      </SidePanel>
    </main>
  );
}
